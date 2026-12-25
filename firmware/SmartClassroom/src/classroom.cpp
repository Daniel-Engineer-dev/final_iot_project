#include "classroom.h"
#include "classroom_network.h"
#include "classroom_topics.h"
#include <cmath>
#include <cstring>
#include <cJSON.h>
#include <esp_random.h>
#include <esp_system.h>
#include "classroom_hardware.h"

namespace {
constexpr uint32_t SAMPLE_INTERVAL_MS = 5000;
constexpr uint32_t SNAPSHOT_INTERVAL_MS = 30000;
constexpr uint32_t SNAPSHOT_RETRY_MS = 1000;
constexpr uint32_t PIR_WARMUP_MS = 60000;
constexpr uint32_t BUZZER_ON_MS = 1500;
constexpr size_t RESPONSE_BUFFER = 320;
constexpr char BUILD_TIME[] = __DATE__ " " __TIME__;

struct SavedResponse {
  char id[49];
  const char *topic;
  char payload[RESPONSE_BUFFER];
};

LightState light;
SecurityState security;
bool windowOpen = false;
bool previousPir = false;
bool samplingDht = false;
uint32_t startedAt;
uint32_t lastSampleAt;
uint32_t lastSnapshotAt;
uint32_t lastSnapshotAttemptAt;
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

} // namespace

static void makeControlResponse(char *out, const char *id, bool window, const char *error = nullptr, bool snapshot = false) {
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

static void makeSecurityResponse(char *out, const char *id = nullptr, const char *error = nullptr, bool snapshot = false) {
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

static void silenceBuzzer() {
  if (security.buzzer) security.buzzer = writeBuzzer(false);
}

static void applySecurity(cJSON *command, char *response, const char *id) {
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

static bool parseColor(const char *text, uint32_t &color) {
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

static bool validCommandId(const char *id) {
  if (!id || !*id || strlen(id) > 48 || strncmp(id, "sync-", 5) == 0) return false;
  for (; *id; ++id) {
    const char x = *id;
    const bool letter = (x >= 'a' && x <= 'z') || (x >= 'A' && x <= 'Z');
    const bool digit = x >= '0' && x <= '9';
    if (!letter && !digit && x != '_' && x != '-') return false;
  }
  return true;
}

static void handleCommand(const CommandMessage &message) {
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
      publishMqtt(entry.topic, entry.payload);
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
  publishMqtt(entry.topic, entry.payload);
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
  if ((mqttNeedsSync() || !publishMqtt(SECURITY_TOPIC, payload)) && motionStarted && missedMotionCount < motionCount) {
    ++missedMotionCount;
    makeSecurityResponse(payload);
  }
  Serial.printf("PIR: %s\n", payload);
}

static bool publishSnapshots() {
  char payload[RESPONSE_BUFFER];
  snprintf(payload, sizeof(payload), "{\"deviceId\":\"%s\",\"status\":\"online\",\"bootId\":\"%s\",\"buildTime\":\"%s\"}",
      deviceId, bootId, BUILD_TIME);
  if (!publishMqtt(AVAILABILITY_TOPIC, payload, true)) return false;
  makeControlResponse(payload, "sync-led", false, rgbAvailable() ? nullptr : "pwm-error", true);
  if (!publishMqtt(CONTROL_TOPIC, payload)) return false;
  makeControlResponse(payload, "sync-window", true, servoAvailable() ? nullptr : "pwm-error", true);
  if (!publishMqtt(CONTROL_TOPIC, payload)) return false;
  makeSecurityResponse(payload, nullptr, nullptr, true);
  return publishMqtt(SECURITY_TOPIC, payload);
}

static void publishEnvironment(float temperature, float humidity) {
  char values[64] = "\"temperature\":null,\"humidity\":null";
  if (std::isfinite(temperature) && std::isfinite(humidity)) {
    snprintf(values, sizeof(values), "\"temperature\":%.1f,\"humidity\":%.1f", temperature, humidity);
  }
  char payload[RESPONSE_BUFFER];
  snprintf(payload, sizeof(payload), "{\"deviceId\":\"%s\",\"bootId\":\"%s\",\"seq\":%lu,%s}",
      deviceId, bootId, static_cast<unsigned long>(sequence++), values);
  Serial.printf("DHT20: %s\n", payload);
  if (!mqttNeedsSync()) publishMqtt(ENV_TOPIC, payload);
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
  if (!mqttNeedsSync()) publishMqtt(SENSING_TOPIC, payload);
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

void startClassroom() {
  Serial.begin(115200);
  startedAt = millis();
  startHardware();
  Serial.printf("SmartClassroom build %s, reset %d, hieu chuan anh sang %s\n", BUILD_TIME,
      static_cast<int>(esp_reset_reason()), isLightCalibrated() ? "co" : "chua");
  identifyBoard();
  connectWifi(deviceId, offlineStatus);
}

void processCommand() {
  CommandMessage message;
  if (readMqttCommand(message)) handleCommand(message);
}

void syncDevices(uint32_t now) {
  if (!mqttIsReady() || now - lastSnapshotAttemptAt < SNAPSHOT_RETRY_MS) return;
  const bool requested = takeMqttSyncRequest();
  if (!requested && now - lastSnapshotAt < SNAPSHOT_INTERVAL_MS) return;

  lastSnapshotAttemptAt = now;
  if (publishSnapshots()) lastSnapshotAt = now;
  else requestMqttSync();
}
