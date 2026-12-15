#include <atomic>
#include <cmath>
#include <WiFi.h>
#include <Wire.h>
#include <mqtt_client.h>
#include "src/MKE_I2C_DHT20/MKE_I2C_DHT20.h"

#if __has_include("cb1.local.h")
#include "cb1.local.h"
#else
#include "cb1.example.h"
#endif

#ifndef ENABLE_ROOM_SENSORS
#define ENABLE_ROOM_SENSORS 0
#endif

constexpr int SDA_PIN = 32;
constexpr int SCL_PIN = 33;
constexpr uint32_t I2C_FREQUENCY_HZ = 100000;
constexpr unsigned long SAMPLE_INTERVAL_MS = 5000;
constexpr char TELEMETRY_TOPIC[] = "classroom/env/telemetry";

#if ENABLE_ROOM_SENSORS
constexpr int LIGHT_PIN = 34;
constexpr int TRIG_PIN = 19;
constexpr int ECHO_PIN = 21;
constexpr char SENSING_TOPIC[] = "classroom/sensing/telemetry";
uint32_t sensingSequence = 0;
#endif

MKE_I2C_DHT20 dht20;
esp_mqtt_client_handle_t mqttClient = nullptr;
std::atomic<bool> mqttConnected{false};
char deviceId[24];
uint32_t sequence = 0;
unsigned long lastSampleAt = 0;
bool i2cReady = false;
bool networkConfigured = false;

void onMqttEvent(void *, esp_event_base_t, int32_t eventId, void *) {
  switch (eventId) {
    case MQTT_EVENT_CONNECTED:
      mqttConnected = true;
      Serial.println("MQTT da ket noi.");
      break;
    case MQTT_EVENT_DISCONNECTED:
      mqttConnected = false;
      Serial.println("MQTT mat ket noi, se thu lai.");
      break;
    default:
      break;
  }
}

void startMqtt() {
  esp_mqtt_client_config_t mqttConfig{};
  mqttConfig.broker.address.hostname = MQTT_HOST;
  mqttConfig.broker.address.port = MQTT_PORT;
  mqttConfig.broker.address.transport = MQTT_TRANSPORT_OVER_TCP;
  mqttConfig.credentials.client_id = deviceId;
  mqttConfig.credentials.username = MQTT_USERNAME;
  mqttConfig.credentials.authentication.password = MQTT_PASSWORD;
  mqttConfig.session.protocol_ver = MQTT_PROTOCOL_V_3_1_1;
  mqttConfig.network.reconnect_timeout_ms = 5000;
  mqttConfig.network.timeout_ms = 1500;

  mqttClient = esp_mqtt_client_init(&mqttConfig);
  if (!mqttClient) {
    Serial.println("Khoi tao MQTT that bai.");
    return;
  }

  if (esp_mqtt_client_register_event(mqttClient, MQTT_EVENT_ANY, onMqttEvent, nullptr) != ESP_OK ||
      esp_mqtt_client_start(mqttClient) != ESP_OK) {
    Serial.println("Khoi dong MQTT that bai.");
    esp_mqtt_client_destroy(mqttClient);
    mqttClient = nullptr;
  }
}

void setup() {
  Serial.begin(115200);
#if ENABLE_ROOM_SENSORS
  analogReadResolution(12);
  pinMode(TRIG_PIN, OUTPUT);
  digitalWrite(TRIG_PIN, LOW);
  pinMode(ECHO_PIN, INPUT);
#endif
  const uint64_t mac = ESP.getEfuseMac();
  snprintf(deviceId, sizeof(deviceId), "nhom07-cb1-%04lX%08lX",
      static_cast<unsigned long>((mac >> 32) & 0xffffULL), static_cast<unsigned long>(mac & 0xffffffffULL));

  i2cReady = Wire.begin(SDA_PIN, SCL_PIN, I2C_FREQUENCY_HZ);
  if (i2cReady) {
    delay(1000);
    Serial.println(dht20.begin() ? "Da tim thay DHT20 (0x38)." : "Chua tim thay DHT20 (0x38), kiem tra nguon va hai day I2C.");
  } else {
    Serial.println("Khoi tao I2C that bai. SDA=D32, SCL=D33.");
  }

  networkConfigured = WIFI_SSID[0] && MQTT_HOST[0] && MQTT_PASSWORD[0];
  if (networkConfigured) {
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  } else {
    Serial.println("Che do Serial. Dien Wi-Fi va broker trong cb1.local.h de gui MQTT.");
  }
}

bool readDht20(float &temperature, float &humidity) {
  if (!i2cReady) return false;

  const int status = dht20.read();
  if (status != MKE_I2C_DHT20_OK) {
    Serial.printf("Loi doc DHT20, ma: %d\n", status);
    return false;
  }

  temperature = dht20.getTemperature();
  humidity = dht20.getHumidity();
  if (!std::isfinite(temperature) || temperature < -40 || temperature > 80 ||
      !std::isfinite(humidity) || humidity < 0 || humidity > 100) {
    Serial.println("DHT20 tra ve so do ngoai mien hop le.");
    return false;
  }

  Serial.printf("DHT20: %.1f C | %.1f %%RH\n", temperature, humidity);
  return true;
}

bool publishJson(const char *topic, const char *payload, int length, size_t capacity) {
  if (length < 0 || length >= static_cast<int>(capacity)) return false;
  if (esp_mqtt_client_publish(mqttClient, topic, payload, length, 0, 0) < 0) {
    Serial.println("Khong gui duoc mau MQTT.");
    return false;
  }
  Serial.printf("MQTT publish: %s\n", payload);
  return true;
}

void publishEnvironment(float temperature, float humidity) {
  char payload[144];
  const int length = snprintf(payload, sizeof(payload),
      "{\"deviceId\":\"%s\",\"seq\":%lu,\"temperature\":%.1f,\"humidity\":%.1f}",
      deviceId, static_cast<unsigned long>(sequence), temperature, humidity);
  if (publishJson(TELEMETRY_TOPIC, payload, length, sizeof(payload))) ++sequence;
}

#if ENABLE_ROOM_SENSORS
float readDistanceCm() {
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(3);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);
  const unsigned long pulseUs = pulseIn(ECHO_PIN, HIGH, 26000);
  return pulseUs * 0.01715f;
}

void publishSensing(int lightAdc, float distanceCm) {
  char distance[16] = "null";
  if (distanceCm >= 2 && distanceCm <= 400) {
    snprintf(distance, sizeof(distance), "%.1f", distanceCm);
  }
  char payload[144];
  const int length = snprintf(payload, sizeof(payload),
      "{\"deviceId\":\"%s\",\"seq\":%lu,\"lightAdc\":%d,\"distanceCm\":%s}",
      deviceId, static_cast<unsigned long>(sensingSequence), lightAdc, distance);
  if (publishJson(SENSING_TOPIC, payload, length, sizeof(payload))) ++sensingSequence;
}
#endif

void loop() {
  delay(10);
  const unsigned long now = millis();
  if (now - lastSampleAt < SAMPLE_INTERVAL_MS) return;
  lastSampleAt = now;

  float temperature;
  float humidity;
  const bool validSample = readDht20(temperature, humidity);
#if ENABLE_ROOM_SENSORS
  const int lightAdc = analogRead(LIGHT_PIN);
  const float distanceCm = readDistanceCm();
  Serial.printf("Anh sang: %d ADC\n", lightAdc);
  if (distanceCm >= 2 && distanceCm <= 400) Serial.printf("Khoang cach: %.1f cm\n", distanceCm);
  else Serial.println("HC-SR04: khong co so do hop le.");
#endif
  if (!networkConfigured) return;

  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Dang cho Wi-Fi.");
    return;
  }
  if (!mqttClient) startMqtt();
  if (!mqttConnected) {
    Serial.print("Dang cho MQTT. IP ESP32: ");
    Serial.println(WiFi.localIP());
    return;
  }
  if (validSample) publishEnvironment(temperature, humidity);
#if ENABLE_ROOM_SENSORS
  publishSensing(lightAdc, distanceCm);
#endif
}
