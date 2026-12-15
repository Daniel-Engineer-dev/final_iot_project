#include <Arduino.h>
#include <WiFi.h>
#include <atomic>
#include <cmath>
#include <cstring>
#include <cJSON.h>
#include <mqtt_client.h>
#include "classroom_hardware.h"

#if __has_include("../classroom.local.h")
#include "../classroom.local.h"
#else
#include "../classroom.example.h"
#endif

namespace {
constexpr char ENV_TOPIC[] = "classroom/env/telemetry";
constexpr char SENSING_TOPIC[] = "classroom/sensing/telemetry";
constexpr char CONTROL_TOPIC[] = "classroom/control/state";
constexpr char SECURITY_TOPIC[] = "classroom/security/event";
constexpr char AVAILABILITY_TOPIC[] = "classroom/device/availability";
constexpr char CONTROL_COMMAND_TOPIC[] = "classroom/control/cmd";
constexpr char SECURITY_COMMAND_TOPIC[] = "classroom/security/cmd";

constexpr uint32_t SAMPLE_INTERVAL_MS = 5000;
constexpr uint32_t SNAPSHOT_INTERVAL_MS = 30000;
constexpr uint32_t PIR_WARMUP_MS = 60000;
constexpr uint32_t BUZZER_ON_MS = 1500;
constexpr size_t COMMAND_BUFFER = 256;
constexpr size_t RESPONSE_BUFFER = 256;

struct CommandMessage {
  bool security;
  char payload[COMMAND_BUFFER];
};

struct SavedResponse {
  char id[49];
  const char *topic;
  char payload[RESPONSE_BUFFER];
};

QueueHandle_t commands;
esp_mqtt_client_handle_t mqttClient;
std::atomic<bool> mqttConnected{false};
std::atomic<bool> mqttSync{false};
LightState light;
SecurityState security;
bool windowOpen = false;
bool previousPir = false;
bool samplingDht = false;
bool wifiConfigured = false;
bool wifiWasConnected = false;
uint32_t startedAt;
uint32_t lastSampleAt;
uint32_t lastSnapshotAt;
uint32_t lastMqttStartAt;
uint32_t buzzerStartedAt;
uint32_t sequence;
char deviceId[32];
char offlineStatus[80];
SavedResponse recentCommands[16]{};
size_t responseIndex;

const char *jsonBool(bool value) {
  return value ? "true" : "false";
}

bool queueJson(const char *topic, const char *payload, bool retain = false) {
  if (!mqttConnected) return false;
  const int result = esp_mqtt_client_enqueue(mqttClient, topic, payload, strlen(payload), 1, retain, true);
  if (result >= 0) return true;
  Serial.printf("Khong gui duoc MQTT %s, ma %d.\n", topic, result);
  return false;
}

bool topicMatches(const esp_mqtt_event_t &event, const char *topic) {
  return event.topic && event.topic_len == static_cast<int>(strlen(topic)) &&
         memcmp(event.topic, topic, event.topic_len) == 0;
}

void receiveMqttData(const esp_mqtt_event_t &event) {
  if (!commands || event.retain || event.current_data_offset != 0 ||
      event.data_len <= 0 || event.data_len != event.total_data_len ||
      event.data_len >= static_cast<int>(COMMAND_BUFFER) || memchr(event.data, '\0', event.data_len)) return;

  CommandMessage message{};
  message.security = topicMatches(event, SECURITY_COMMAND_TOPIC);
  if (!message.security && !topicMatches(event, CONTROL_COMMAND_TOPIC)) return;
  memcpy(message.payload, event.data, event.data_len);
  if (xQueueSend(commands, &message, 0) != pdTRUE) Serial.println("Hang doi lenh MQTT da day.");
}

void onMqttEvent(void *, esp_event_base_t, int32_t id, void *data) {
  switch (id) {
    case MQTT_EVENT_CONNECTED:
      if (esp_mqtt_client_subscribe(mqttClient, CONTROL_COMMAND_TOPIC, 1) < 0 ||
          esp_mqtt_client_subscribe(mqttClient, SECURITY_COMMAND_TOPIC, 1) < 0) {
        Serial.println("Khong the dang ky topic dieu khien MQTT.");
        return;
      }
      mqttConnected = true;
      mqttSync = true;
      Serial.println("MQTT da ket noi.");
      return;
    case MQTT_EVENT_DISCONNECTED:
      mqttConnected = false;
      Serial.println("MQTT mat ket noi, se tu thu lai.");
      return;
    case MQTT_EVENT_DATA:
      receiveMqttData(*static_cast<esp_mqtt_event_t *>(data));
      return;
    case MQTT_EVENT_ERROR:
      Serial.println("Loi ket noi MQTT. Kiem tra broker va xac thuc.");
      return;
    default:
      return;
  }
}

void startMqtt() {
  esp_mqtt_client_config_t config{};
  config.broker.address.hostname = MQTT_HOST;
  config.broker.address.port = MQTT_PORT;
  config.broker.address.transport = MQTT_TRANSPORT_OVER_TCP;
  config.credentials.client_id = deviceId;
  config.credentials.username = MQTT_USERNAME;
  config.credentials.authentication.password = MQTT_PASSWORD;
  config.session.protocol_ver = MQTT_PROTOCOL_V_3_1_1;
  config.session.last_will.topic = AVAILABILITY_TOPIC;
  config.session.last_will.msg = offlineStatus;
  config.session.last_will.qos = 1;
  config.session.last_will.retain = true;
  config.session.keepalive = 15;
  config.network.reconnect_timeout_ms = 5000;
  config.network.timeout_ms = 1500;
  config.buffer.size = 1024;
  config.outbox.limit = 16384;
  mqttClient = esp_mqtt_client_init(&config);
  if (!mqttClient) {
    Serial.println("Khoi tao MQTT that bai.");
    return;
  }
  if (esp_mqtt_client_register_event(mqttClient, MQTT_EVENT_ANY, onMqttEvent, nullptr) == ESP_OK &&
      esp_mqtt_client_start(mqttClient) == ESP_OK) return;

  Serial.println("Khoi dong MQTT that bai.");
  esp_mqtt_client_destroy(mqttClient);
  mqttClient = nullptr;
}

void updateNetwork(uint32_t now) {
  if (!wifiConfigured) return;
  const bool wifiConnected = WiFi.status() == WL_CONNECTED;
  if (wifiConnected != wifiWasConnected) {
    if (wifiConnected) {
      Serial.print("Wi-Fi da ket noi. IP ESP32: ");
      Serial.println(WiFi.localIP());
      lastMqttStartAt = now - SAMPLE_INTERVAL_MS;
    } else {
      Serial.println("Wi-Fi mat ket noi, se tu thu lai.");
    }
    wifiWasConnected = wifiConnected;
  }
  if (wifiConnected && !mqttClient && now - lastMqttStartAt >= SAMPLE_INTERVAL_MS) {
    lastMqttStartAt = now;
    startMqtt();
  }
}

void makeControlResponse(char *out, const char *id, bool window, const char *error = nullptr, bool snapshot = false) {
  char extraFields[64] = "";
  if (snapshot) strlcpy(extraFields, ",\"snapshot\":true", sizeof(extraFields));
  if (error) {
    const size_t length = strlen(extraFields);
    snprintf(extraFields + length, sizeof(extraFields) - length, ",\"error\":\"%s\"", error);
  }
  if (window) {
    snprintf(out, RESPONSE_BUFFER,
        "{\"deviceId\":\"%s\",\"seq\":%lu,\"commandId\":\"%s\",\"device\":\"window\",\"applied\":%s,\"open\":%s,\"angle\":%u%s}",
        deviceId, static_cast<unsigned long>(sequence++), id, jsonBool(!error), jsonBool(windowOpen), windowAngle(windowOpen), extraFields);
    return;
  }
  snprintf(out, RESPONSE_BUFFER,
      "{\"deviceId\":\"%s\",\"seq\":%lu,\"commandId\":\"%s\",\"device\":\"led\",\"applied\":%s,\"on\":%s,\"color\":\"#%06lx\",\"brightness\":%u%s}",
      deviceId, static_cast<unsigned long>(sequence++), id, jsonBool(!error), jsonBool(light.on),
      static_cast<unsigned long>(light.color), static_cast<unsigned int>(light.brightness), extraFields);
}

void makeSecurityResponse(char *out, const char *id = nullptr, const char *error = nullptr, bool snapshot = false) {
  char commandFields[112] = "";
  if (id && error) {
    snprintf(commandFields, sizeof(commandFields), ",\"commandId\":\"%s\",\"applied\":false,\"error\":\"%s\"", id, error);
  } else if (id) {
    snprintf(commandFields, sizeof(commandFields), ",\"commandId\":\"%s\",\"applied\":true", id);
  } else if (snapshot) {
    strlcpy(commandFields, ",\"snapshot\":true", sizeof(commandFields));
  }
  snprintf(out, RESPONSE_BUFFER,
      "{\"deviceId\":\"%s\",\"seq\":%lu,\"armed\":%s,\"motion\":%s,\"buzzer\":%s,\"ready\":%s%s}",
      deviceId, static_cast<unsigned long>(sequence++), jsonBool(security.armed), jsonBool(security.motion),
      jsonBool(security.buzzer), jsonBool(security.ready), commandFields);
}

void clearAlarm() {
  security.motion = false;
  if (security.buzzer) security.buzzer = writeBuzzer(false);
  previousPir = pirDetected();
}

void applySecurity(cJSON *command, char *response, const char *id) {
  const auto *armed = cJSON_GetObjectItemCaseSensitive(command, "armed");
  const auto *clear = cJSON_GetObjectItemCaseSensitive(command, "clear");
  if (cJSON_IsBool(armed) && !clear) {
    if (security.armed != cJSON_IsTrue(armed)) {
      clearAlarm();
      security.armed = cJSON_IsTrue(armed);
      if (security.armed) previousPir = false;
    }
  } else if (cJSON_IsTrue(clear) && !armed) {
    clearAlarm();
  } else {
    makeSecurityResponse(response, id, "invalid-command");
    return;
  }
  makeSecurityResponse(response, id);
}

int hexDigit(char ch) {
  if (ch >= '0' && ch <= '9') return ch - '0';
  if (ch >= 'a' && ch <= 'f') return ch - 'a' + 10;
  if (ch >= 'A' && ch <= 'F') return ch - 'A' + 10;
  return -1;
}

bool parseColor(const char *text, uint32_t &color) {
  if (!text || strlen(text) != 7 || text[0] != '#') return false;
  color = 0;
  for (int i = 1; i < 7; ++i) {
    const int digit = hexDigit(text[i]);
    if (digit < 0) return false;
    color = color * 16 + digit;
  }
  return true;
}

const char *applyLed(cJSON *command) {
  LightState next;
  const auto *brightness = cJSON_GetObjectItemCaseSensitive(command, "brightness");
  const auto *on = cJSON_GetObjectItemCaseSensitive(command, "on");
  const char *color = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(command, "color"));
  if (!parseColor(color, next.color) || !cJSON_IsNumber(brightness) || !cJSON_IsBool(on)) return "invalid-command";
  const double level = cJSON_GetNumberValue(brightness);
  if (level < 0 || level > 100 || std::floor(level) != level) return "invalid-command";
  next.on = cJSON_IsTrue(on);
  next.brightness = static_cast<uint8_t>(level);
  if (!writeRgb(next)) return "pwm-error";
  light = next;
  return nullptr;
}

const char *applyWindow(cJSON *command) {
  const auto *open = cJSON_GetObjectItemCaseSensitive(command, "open");
  if (!cJSON_IsBool(open)) return "invalid-command";
  if (!writeWindow(cJSON_IsTrue(open))) return "pwm-error";
  windowOpen = cJSON_IsTrue(open);
  return nullptr;
}

bool validCommandId(const char *id) {
  if (!id || !*id || strlen(id) > 48 || strncmp(id, "sync-", 5) == 0) return false;
  for (; *id; ++id) {
    const char x = *id;
    const bool letter = (x >= 'a' && x <= 'z') || (x >= 'A' && x <= 'Z');
    const bool digit = x >= '0' && x <= '9';
    if (!letter && !digit && x != '_' && x != '-') return false;
  }
  return true;
}

void handleCommand(const CommandMessage &message) {
  cJSON *command = cJSON_ParseWithOpts(message.payload, nullptr, true);
  const char *id = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(command, "commandId"));
  const char *device = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(command, "device"));
  if (!validCommandId(id) || !device) {
    cJSON_Delete(command);
    return;
  }
  const bool window = strcmp(device, "window") == 0;
  const bool validDevice = message.security ? strcmp(device, "security") == 0 : (window || strcmp(device, "led") == 0);
  if (!validDevice) {
    cJSON_Delete(command);
    return;
  }
  const char *topic = message.security ? SECURITY_TOPIC : CONTROL_TOPIC;
  for (const auto &entry : recentCommands) {
    if (entry.topic == topic && strcmp(entry.id, id) == 0) {
      queueJson(entry.topic, entry.payload);
      cJSON_Delete(command);
      return;
    }
  }

  auto &entry = recentCommands[responseIndex];
  responseIndex = (responseIndex + 1) % (sizeof(recentCommands) / sizeof(recentCommands[0]));
  strlcpy(entry.id, id, sizeof(entry.id));
  entry.topic = topic;
  if (message.security) {
    applySecurity(command, entry.payload, id);
  } else {
    const char *error = window ? applyWindow(command) : applyLed(command);
    makeControlResponse(entry.payload, id, window, error);
  }
  Serial.printf("Lenh %s: %s\n", device, entry.payload);
  queueJson(entry.topic, entry.payload);
  cJSON_Delete(command);
}

void updateSecurity(uint32_t now) {
  const SecurityState old = security;
  if (!security.ready && now - startedAt >= PIR_WARMUP_MS) security.ready = true;
  if (security.armed && security.ready) {
    const bool active = pirDetected();
    if (active && !previousPir) {
      security.buzzer = writeBuzzer(true);
      buzzerStartedAt = now;
      security.motion = true;
    } else if (!active) {
      security.motion = false;
    }
    previousPir = active;
  }
  if (security.buzzer && now - buzzerStartedAt >= BUZZER_ON_MS) security.buzzer = writeBuzzer(false);
  if (security.motion == old.motion && security.buzzer == old.buzzer && security.ready == old.ready) return;

  char payload[RESPONSE_BUFFER];
  makeSecurityResponse(payload);
  Serial.printf("PIR: %s\n", payload);
  queueJson(SECURITY_TOPIC, payload);
}

void publishSnapshots(uint32_t now) {
  char payload[RESPONSE_BUFFER];
  snprintf(payload, sizeof(payload), "{\"deviceId\":\"%s\",\"status\":\"online\"}", deviceId);
  queueJson(AVAILABILITY_TOPIC, payload, true);
  makeControlResponse(payload, "sync-led", false, rgbAvailable() ? nullptr : "pwm-error", true);
  queueJson(CONTROL_TOPIC, payload);
  makeControlResponse(payload, "sync-window", true, servoAvailable() ? nullptr : "pwm-error", true);
  queueJson(CONTROL_TOPIC, payload);
  makeSecurityResponse(payload, nullptr, nullptr, true);
  queueJson(SECURITY_TOPIC, payload);
  lastSnapshotAt = now;
}

void publishEnvironment(float temperature, float humidity) {
  char values[64] = "\"temperature\":null,\"humidity\":null";
  if (std::isfinite(temperature) && std::isfinite(humidity)) {
    snprintf(values, sizeof(values), "\"temperature\":%.1f,\"humidity\":%.1f", temperature, humidity);
  }
  char payload[144];
  snprintf(payload, sizeof(payload), "{\"deviceId\":\"%s\",\"seq\":%lu,%s}",
      deviceId, static_cast<unsigned long>(sequence++), values);
  Serial.printf("DHT20: %s\n", payload);
  queueJson(ENV_TOPIC, payload);
}

void updateMeasurements(uint32_t now) {
  constexpr uint8_t maxDistanceAttempts = 3;
  constexpr uint32_t distanceSpacingMs = 65;
  static uint8_t distanceAttempts = 0;
  static uint32_t distanceAttemptAt = 0;
  static int pendingLight = 0;
  static bool samplingSensing = false;

  if (now - lastSampleAt >= SAMPLE_INTERVAL_MS) {
    lastSampleAt = now;
    samplingDht = beginEnvironmentSample();
    if (!samplingDht) {
      Serial.println("DHT20 khong phan hoi tren I2C.");
      publishEnvironment(NAN, NAN);
    }

    pendingLight = readLightAdc();
    distanceAttempts = 0;
    samplingSensing = true;
  }

  if (samplingSensing && (distanceAttempts == 0 || now - distanceAttemptAt >= distanceSpacingMs)) {
    distanceAttemptAt = millis();
    const float distanceCm = readDistanceCm();
    ++distanceAttempts;
    if (std::isfinite(distanceCm) || distanceAttempts >= maxDistanceAttempts) {
      char distance[16] = "null";
      if (std::isfinite(distanceCm)) snprintf(distance, sizeof(distance), "%.1f", distanceCm);
      char payload[192];
      snprintf(payload, sizeof(payload),
          "{\"deviceId\":\"%s\",\"seq\":%lu,\"lightAdc\":%d,\"lightPercent\":%d,\"distanceCm\":%s}",
          deviceId, static_cast<unsigned long>(sequence++), pendingLight, lightPercent(pendingLight), distance);
      Serial.printf("Cam bien: %s\n", payload);
      queueJson(SENSING_TOPIC, payload);
      samplingSensing = false;
    }
  }

  if (!samplingDht || environmentSamplePending()) return;
  samplingDht = false;
  float temperature;
  float humidity;
  if (!readEnvironment(temperature, humidity)) {
    Serial.println("DHT20 tra ve mau loi hoac khong hop le.");
    publishEnvironment(NAN, NAN);
    return;
  }
  publishEnvironment(temperature, humidity);
}
}

void startClassroom() {
  Serial.begin(115200);
  startedAt = millis();
  startHardware();
  commands = xQueueCreate(8, sizeof(CommandMessage));

  const uint64_t mac = ESP.getEfuseMac();
  snprintf(deviceId, sizeof(deviceId), "nhom07-esp32-%04lX%08lX",
      static_cast<unsigned long>((mac >> 32) & 0xffffULL), static_cast<unsigned long>(mac & 0xffffffffULL));
  snprintf(offlineStatus, sizeof(offlineStatus), "{\"deviceId\":\"%s\",\"status\":\"offline\"}", deviceId);

  wifiConfigured = commands && WIFI_SSID[0] && MQTT_HOST[0] && MQTT_PASSWORD[0];
  if (wifiConfigured) {
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    Serial.println("Dang ket noi Wi-Fi.");
  } else {
    Serial.println("Che do Serial. Kiem tra cau hinh classroom.local.h.");
  }
}

void updateClassroom() {
  const uint32_t now = millis();
  updateNetwork(now);
  CommandMessage message;
  if (commands && xQueueReceive(commands, &message, 0) == pdTRUE) handleCommand(message);
  updateSecurity(now);
  if (mqttConnected && (mqttSync.exchange(false) || now - lastSnapshotAt >= SNAPSHOT_INTERVAL_MS)) publishSnapshots(now);
  updateMeasurements(now);
  delay(5);
}
