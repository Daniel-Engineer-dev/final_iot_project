#include "classroom.h"
#include <WiFi.h>
#include <atomic>
#include <cmath>
#include <cstring>
#include <cJSON.h>
#include <esp_random.h>
#include <esp_system.h>
#include <mqtt_client.h>
#include "classroom_config.h"
#include "classroom_hardware.h"

namespace {
constexpr char ENV_TOPIC[] = "classroom/env/telemetry";
constexpr char SENSING_TOPIC[] = "classroom/sensing/telemetry";
constexpr char CONTROL_TOPIC[] = "classroom/control/state";
constexpr char SECURITY_TOPIC[] = "classroom/security/event";
constexpr char AVAILABILITY_TOPIC[] = "classroom/device/availability";
constexpr char CONTROL_COMMAND_TOPIC[] = "classroom/control/cmd";
constexpr char SECURITY_COMMAND_TOPIC[] = "classroom/security/cmd";
constexpr esp_mqtt_topic_t COMMAND_SUBSCRIPTIONS[] = {{CONTROL_COMMAND_TOPIC, 1}, {SECURITY_COMMAND_TOPIC, 1}};
constexpr size_t COMMAND_SUBSCRIPTION_COUNT = sizeof(COMMAND_SUBSCRIPTIONS) / sizeof(COMMAND_SUBSCRIPTIONS[0]);

constexpr uint32_t SAMPLE_INTERVAL_MS = 5000;
constexpr uint32_t WIFI_RETRY_MS = 15000;
constexpr uint32_t WIFI_LEASE_TIMEOUT_MS = 45000;
constexpr uint32_t SNAPSHOT_INTERVAL_MS = 30000;
constexpr uint32_t SUBSCRIPTION_RETRY_MS = 5000;
constexpr uint32_t SNAPSHOT_RETRY_MS = 1000;
constexpr uint32_t PIR_WARMUP_MS = 60000;
constexpr uint32_t BUZZER_ON_MS = 1500;
constexpr size_t COMMAND_BUFFER = 256;
constexpr size_t RESPONSE_BUFFER = 320;
constexpr char BUILD_TIME[] = __DATE__ " " __TIME__;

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
std::atomic<bool> brokerConnected{false};
std::atomic<bool> mqttConnected{false};
std::atomic<bool> mqttSync{false};
std::atomic<uint32_t> lastSubscriptionAttemptAt{0};
int commandSubscriptionId = -1;
LightState light;
SecurityState security;
bool windowOpen = false;
bool previousPir = false;
bool samplingDht = false;
bool wifiConfigured = false;
bool wifiWasConnected = false;
std::atomic<uint8_t> wifiDisconnectReason{0};
uint32_t lastWifiAttemptAt;
uint32_t startedAt;
uint32_t lastSampleAt;
uint32_t lastSnapshotAt;
uint32_t lastSnapshotAttemptAt;
uint32_t lastMqttStartAt;
uint32_t buzzerStartedAt;
uint32_t sequence;
uint32_t motionCount;
uint32_t missedMotionCount;
char deviceId[32];
char bootId[17];
char offlineStatus[160];
SavedResponse recentCommands[16]{};
size_t responseIndex;

const char *jsonBool(bool value) {
  return value ? "true" : "false";
}

bool queueJson(const char *topic, const char *payload, bool retain = false) {
  if (!wifiWasConnected || !mqttConnected) return false;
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
  if (!mqttConnected || !commands || event.retain || event.current_data_offset != 0 ||
      event.data_len <= 0 || event.data_len != event.total_data_len ||
      event.data_len >= static_cast<int>(COMMAND_BUFFER) || memchr(event.data, '\0', event.data_len)) return;

  CommandMessage message{};
  message.security = topicMatches(event, SECURITY_COMMAND_TOPIC);
  if (!message.security && !topicMatches(event, CONTROL_COMMAND_TOPIC)) return;
  memcpy(message.payload, event.data, event.data_len);
  if (xQueueSend(commands, &message, 0) != pdTRUE) Serial.println("Hang doi lenh MQTT da day.");
}

void subscribeCommands(esp_mqtt_client_handle_t client) {
  lastSubscriptionAttemptAt = millis();
  commandSubscriptionId = esp_mqtt_client_subscribe_multiple(client, COMMAND_SUBSCRIPTIONS, COMMAND_SUBSCRIPTION_COUNT);
  if (commandSubscriptionId < 0) Serial.println("Chua gui duoc SUBSCRIBE, se thu lai.");
}

void acceptCommandSubscriptions(const esp_mqtt_event_t &event) {
  if (!brokerConnected || commandSubscriptionId < 0 || event.msg_id != commandSubscriptionId) return;
  commandSubscriptionId = -1;
  if (!event.data || event.data_len != static_cast<int>(COMMAND_SUBSCRIPTION_COUNT) ||
      event.data[0] != 1 || event.data[1] != 1) {
    Serial.println("Broker chua xac nhan QoS 1 cho hai topic dieu khien, se thu lai.");
    return;
  }
  mqttSync = true;
  mqttConnected = true;
  Serial.println("MQTT da xac nhan hai topic dieu khien.");
}

void onMqttEvent(void *, esp_event_base_t, int32_t id, void *data) {
  const auto &event = *static_cast<esp_mqtt_event_t *>(data);
  switch (id) {
    case MQTT_EVENT_CONNECTED:
      mqttConnected = false;
      subscribeCommands(event.client);
      brokerConnected = true;
      return;
    case MQTT_EVENT_SUBSCRIBED:
      acceptCommandSubscriptions(event);
      return;
    case MQTT_USER_EVENT:
      if (brokerConnected && !mqttConnected) subscribeCommands(event.client);
      return;
    case MQTT_EVENT_DISCONNECTED:
      brokerConnected = false;
      mqttConnected = false;
      mqttSync = false;
      commandSubscriptionId = -1;
      if (commands) xQueueReset(commands);
      Serial.println("MQTT mat ket noi, se tu thu lai.");
      return;
    case MQTT_EVENT_DATA:
      receiveMqttData(event);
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
  // Allow delayed PUBACKs on a shared LAN before resending a QoS 1 frame.
  config.session.message_retransmit_timeout = 10000;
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

} // Các hàm bên dưới chạy trong vòng lặp chính.

void maintainConnection(uint32_t now) {
  if (!wifiConfigured) return;
  const bool wifiConnected = WiFi.isConnected();
  if (wifiConnected != wifiWasConnected) {
    if (wifiConnected) {
      wifiDisconnectReason = 0;
      Serial.print("Wi-Fi da ket noi. IP ESP32: ");
      Serial.println(WiFi.localIP());
      lastMqttStartAt = now - SAMPLE_INTERVAL_MS;
    } else {
      lastWifiAttemptAt = now;
      Serial.println("Wi-Fi mat ket noi, se tu thu lai.");
    }
    wifiWasConnected = wifiConnected;
  }
  // Some association failures stop automatic retries before the first IP lease.
  // An associated station can also stall waiting for DHCP. Keep sampling during both waits.
  const uint32_t retryAfter = WiFi.STA.connected() ? WIFI_LEASE_TIMEOUT_MS : WIFI_RETRY_MS;
  if (!wifiConnected && now - lastWifiAttemptAt >= retryAfter) {
    lastWifiAttemptAt = now;
    const uint8_t reason = wifiDisconnectReason.exchange(0);
    if (reason) {
      Serial.printf("Wi-Fi disconnected: %u (%s). Retrying.\n", static_cast<unsigned>(reason),
          WiFi.STA.disconnectReasonName(static_cast<wifi_err_reason_t>(reason)));
    } else {
      Serial.println("Wi-Fi connection timed out. Retrying.");
    }
    if (!WiFi.reconnect()) Serial.println("Wi-Fi retry could not start.");
  }
  if (wifiConnected && !mqttClient && now - lastMqttStartAt >= SAMPLE_INTERVAL_MS) {
    lastMqttStartAt = now;
    startMqtt();
  }
  const uint32_t attemptedAt = lastSubscriptionAttemptAt;
  if (wifiConnected && brokerConnected && !mqttConnected && millis() - attemptedAt >= SUBSCRIPTION_RETRY_MS) {
    lastSubscriptionAttemptAt = millis();
    esp_mqtt_event_t event{};
    event.event_id = MQTT_USER_EVENT;
    event.client = mqttClient;
    esp_mqtt_dispatch_custom_event(mqttClient, &event);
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
      "{\"deviceId\":\"%s\",\"seq\":%lu,\"bootId\":\"%s\",\"armed\":%s,\"motion\":%s,\"buzzer\":%s,\"ready\":%s,"
      "\"motionCount\":%lu,\"missedMotionCount\":%lu%s}",
      deviceId, static_cast<unsigned long>(sequence++), bootId, jsonBool(security.armed), jsonBool(security.motion),
      jsonBool(security.buzzer), jsonBool(security.ready), static_cast<unsigned long>(motionCount),
      static_cast<unsigned long>(missedMotionCount), commandFields);
}

void silenceBuzzer() {
  if (security.buzzer) security.buzzer = writeBuzzer(false);
}

void applySecurity(cJSON *command, char *response, const char *id) {
  const auto *armed = cJSON_GetObjectItemCaseSensitive(command, "armed");
  const auto *clear = cJSON_GetObjectItemCaseSensitive(command, "clear");
  if (cJSON_IsBool(armed) && !clear) {
    if (security.armed != cJSON_IsTrue(armed)) {
      silenceBuzzer();
      security.armed = cJSON_IsTrue(armed);
      security.motion = false;
      previousPir = false;
    }
  } else if (cJSON_IsTrue(clear) && !armed) {
    silenceBuzzer();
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
  const auto *angle = cJSON_GetObjectItemCaseSensitive(command, "angle");
  if ((!open && !angle) || (open && !cJSON_IsBool(open))) return "invalid-command";
  bool targetOpen = cJSON_IsTrue(open);
  if (angle) {
    if (!cJSON_IsNumber(angle)) return "invalid-command";
    const double value = cJSON_GetNumberValue(angle);
    if (value != windowAngle(false) && value != windowAngle(true)) return "invalid-command";
    const bool angleOpen = value == windowAngle(true);
    if (open && targetOpen != angleOpen) return "invalid-command";
    targetOpen = angleOpen;
  }
  if (!writeWindow(targetOpen)) return "pwm-error";
  windowOpen = targetOpen;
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

void monitorMotion(uint32_t now) {
  const SecurityState old = security;
  bool motionStarted = false;
  if (!security.ready && now - startedAt >= PIR_WARMUP_MS) security.ready = true;
  if (security.armed && security.ready) {
    const bool active = pirDetected();
    motionStarted = active && !previousPir;
    if (motionStarted) {
      if (motionCount < UINT32_MAX) ++motionCount;
      security.buzzer = writeBuzzer(true);
      buzzerStartedAt = now;
    }
    security.motion = active;
    previousPir = active;
  }
  if (security.buzzer && now - buzzerStartedAt >= BUZZER_ON_MS) silenceBuzzer();
  if (security.motion == old.motion && security.buzzer == old.buzzer && security.ready == old.ready) return;

  char payload[RESPONSE_BUFFER];
  makeSecurityResponse(payload);
  if ((mqttSync || !queueJson(SECURITY_TOPIC, payload)) && motionStarted && missedMotionCount < motionCount) {
    ++missedMotionCount;
    makeSecurityResponse(payload);
  }
  Serial.printf("PIR: %s\n", payload);
}

bool publishSnapshots() {
  char payload[RESPONSE_BUFFER];
  snprintf(payload, sizeof(payload), "{\"deviceId\":\"%s\",\"status\":\"online\",\"bootId\":\"%s\",\"buildTime\":\"%s\"}",
      deviceId, bootId, BUILD_TIME);
  if (!queueJson(AVAILABILITY_TOPIC, payload, true)) return false;
  makeControlResponse(payload, "sync-led", false, rgbAvailable() ? nullptr : "pwm-error", true);
  if (!queueJson(CONTROL_TOPIC, payload)) return false;
  makeControlResponse(payload, "sync-window", true, servoAvailable() ? nullptr : "pwm-error", true);
  if (!queueJson(CONTROL_TOPIC, payload)) return false;
  makeSecurityResponse(payload, nullptr, nullptr, true);
  return queueJson(SECURITY_TOPIC, payload);
}

void publishEnvironment(float temperature, float humidity) {
  char values[64] = "\"temperature\":null,\"humidity\":null";
  if (std::isfinite(temperature) && std::isfinite(humidity)) {
    snprintf(values, sizeof(values), "\"temperature\":%.1f,\"humidity\":%.1f", temperature, humidity);
  }
  char payload[RESPONSE_BUFFER];
  snprintf(payload, sizeof(payload), "{\"deviceId\":\"%s\",\"bootId\":\"%s\",\"seq\":%lu,%s}",
      deviceId, bootId, static_cast<unsigned long>(sequence++), values);
  Serial.printf("DHT20: %s\n", payload);
  if (!mqttSync) queueJson(ENV_TOPIC, payload);
}

static void publishSensing(int adcReading, const DistanceReading &reading, uint8_t distanceAttempts) {
  const char *status = distanceStatusName(reading.status);
  char adc[8] = "null";
  char percent[8] = "null";
  if (adcReading >= 0) {
    snprintf(adc, sizeof(adc), "%d", adcReading);
    snprintf(percent, sizeof(percent), "%d", lightPercent(adcReading));
  }
  char distance[16] = "null";
  if (reading.status == DistanceStatus::OK) snprintf(distance, sizeof(distance), "%.1f", reading.cm);
  char payload[RESPONSE_BUFFER];
  snprintf(payload, sizeof(payload),
      "{\"deviceId\":\"%s\",\"bootId\":\"%s\",\"seq\":%lu,\"lightAdc\":%s,\"lightPercent\":%s,\"lightCalibrated\":%s,"
      "\"distanceCm\":%s,\"distanceStatus\":\"%s\",\"distanceEchoUs\":%lu,\"distanceAttempts\":%u}",
      deviceId, bootId, static_cast<unsigned long>(sequence++), adc, percent,
      jsonBool(isLightCalibrated()), distance, status, static_cast<unsigned long>(reading.echoUs),
      static_cast<unsigned int>(distanceAttempts));
  Serial.printf("Cam bien: %s\n", payload);
  if (!mqttSync) queueJson(SENSING_TOPIC, payload);
}

void sampleSensors(uint32_t now) {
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
    const DistanceReading reading = readDistance();
    ++distanceAttempts;
    const char *status = distanceStatusName(reading.status);
    Serial.printf("HC-SR04: lan %u/%u, %s, echo %lu us\n", static_cast<unsigned int>(distanceAttempts),
        static_cast<unsigned int>(maxDistanceAttempts), status, static_cast<unsigned long>(reading.echoUs));
    if (reading.status == DistanceStatus::OK || distanceAttempts >= maxDistanceAttempts) {
      publishSensing(pendingLight, reading, distanceAttempts);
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

static void identifyBoard() {
  const uint64_t mac = ESP.getEfuseMac();
  snprintf(deviceId, sizeof(deviceId), "nhom07-esp32-%04lX%08lX",
      static_cast<unsigned long>((mac >> 32) & 0xffffULL), static_cast<unsigned long>(mac & 0xffffffffULL));
  const unsigned long bootHigh = esp_random();
  const unsigned long bootLow = esp_random();
  snprintf(bootId, sizeof(bootId), "%08lx%08lx", bootHigh, bootLow);
  snprintf(offlineStatus, sizeof(offlineStatus), "{\"deviceId\":\"%s\",\"status\":\"offline\",\"bootId\":\"%s\",\"buildTime\":\"%s\"}",
      deviceId, bootId, BUILD_TIME);
}

static void connectWifi() {
  wifiConfigured = commands && WIFI_SSID[0] && MQTT_HOST[0] && MQTT_PASSWORD[0];
  if (wifiConfigured) {
    WiFi.persistent(false);
    WiFi.onEvent([](WiFiEvent_t, WiFiEventInfo_t info) {
      wifiDisconnectReason = info.wifi_sta_disconnected.reason;
    }, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
    WiFi.mode(WIFI_STA);
    WiFi.setSleep(false);
    WiFi.setAutoReconnect(false);
    WiFi.setScanMethod(WIFI_ALL_CHANNEL_SCAN);
    lastWifiAttemptAt = millis();
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    Serial.println("Dang ket noi Wi-Fi.");
  } else {
    Serial.println("Che do Serial. Kiem tra cau hinh classroom.local.h.");
  }
}

void startClassroom() {
  Serial.begin(115200);
  startedAt = millis();
  startHardware();
  commands = xQueueCreate(8, sizeof(CommandMessage));
  Serial.printf("SmartClassroom build %s, reset %d, hieu chuan anh sang %s\n", BUILD_TIME,
      static_cast<int>(esp_reset_reason()), isLightCalibrated() ? "co" : "chua");
  identifyBoard();
  connectWifi();
}

void processCommand() {
  if (!commands || !wifiWasConnected || !mqttConnected || mqttSync) return;
  CommandMessage message;
  if (xQueueReceive(commands, &message, 0) == pdTRUE && mqttConnected) {
    handleCommand(message);
  }
}

void syncDevices(uint32_t now) {
  if (!mqttConnected || now - lastSnapshotAttemptAt < SNAPSHOT_RETRY_MS) return;
  const bool requested = mqttSync.exchange(false);
  if (!requested && now - lastSnapshotAt < SNAPSHOT_INTERVAL_MS) return;

  lastSnapshotAttemptAt = now;
  if (publishSnapshots()) lastSnapshotAt = now;
  else mqttSync = true;
}
