#include "classroom_network.h"
#include "classroom_topics.h"

#if __has_include("../classroom.local.h")
#include "../classroom.local.h"
#else
#include "../classroom.example.h"
#endif

#include <WiFi.h>
#include <atomic>
#include <cstring>
#include <mqtt_client.h>

namespace {
constexpr esp_mqtt_topic_t COMMAND_SUBSCRIPTIONS[] = {{CONTROL_COMMAND_TOPIC, 1}, {SECURITY_COMMAND_TOPIC, 1}};
constexpr size_t COMMAND_SUBSCRIPTION_COUNT = sizeof(COMMAND_SUBSCRIPTIONS) / sizeof(COMMAND_SUBSCRIPTIONS[0]);

constexpr uint32_t WIFI_RETRY_MS = 15000;
constexpr uint32_t WIFI_LEASE_TIMEOUT_MS = 45000;
constexpr uint32_t MQTT_START_RETRY_MS = 5000;
constexpr uint32_t SUBSCRIPTION_RETRY_MS = 5000;
QueueHandle_t commands;
esp_mqtt_client_handle_t mqttClient;
std::atomic<bool> brokerConnected{false};
std::atomic<bool> mqttConnected{false};
std::atomic<bool> mqttSync{false};
std::atomic<uint32_t> lastSubscriptionAttemptAt{0};
int commandSubscriptionId = -1;
bool wifiConfigured = false;
bool wifiWasConnected = false;
std::atomic<uint8_t> wifiDisconnectReason{0};
uint32_t lastWifiAttemptAt;
uint32_t lastMqttStartAt;
char deviceId[32];
char offlineStatus[160];

bool topicMatches(const esp_mqtt_event_t &event, const char *topic) {
  return event.topic && event.topic_len == static_cast<int>(strlen(topic)) &&
         memcmp(event.topic, topic, event.topic_len) == 0;
}

void receiveMqttData(const esp_mqtt_event_t &event) {
  if (!mqttConnected || !commands || event.retain || event.current_data_offset != 0 ||
      event.data_len <= 0 || event.data_len != event.total_data_len ||
      event.data_len >= static_cast<int>(sizeof(CommandMessage::payload)) || memchr(event.data, '\0', event.data_len)) return;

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

} // namespace

void connectWifi(const char *id, const char *offlineMessage) {
  strlcpy(deviceId, id, sizeof(deviceId));
  strlcpy(offlineStatus, offlineMessage, sizeof(offlineStatus));
  commands = xQueueCreate(8, sizeof(CommandMessage));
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

void maintainConnection(uint32_t now) {
  if (!wifiConfigured) return;
  const bool wifiConnected = WiFi.isConnected();
  if (wifiConnected != wifiWasConnected) {
    if (wifiConnected) {
      wifiDisconnectReason = 0;
      Serial.print("Wi-Fi da ket noi. IP ESP32: ");
      Serial.println(WiFi.localIP());
      lastMqttStartAt = now - MQTT_START_RETRY_MS;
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
  if (wifiConnected && !mqttClient && now - lastMqttStartAt >= MQTT_START_RETRY_MS) {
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

bool publishMqtt(const char *topic, const char *payload, bool retain) {
  if (!wifiWasConnected || !mqttConnected) return false;
  const int result = esp_mqtt_client_enqueue(mqttClient, topic, payload, strlen(payload), 1, retain, true);
  if (result >= 0) return true;
  Serial.printf("Khong gui duoc MQTT %s, ma %d.\n", topic, result);
  return false;
}

bool readMqttCommand(CommandMessage &message) {
  if (!commands || !wifiWasConnected || !mqttConnected || mqttSync) return false;
  return xQueueReceive(commands, &message, 0) == pdTRUE && mqttConnected;
}

bool mqttIsReady() { return mqttConnected; }
bool mqttNeedsSync() { return mqttSync; }
bool takeMqttSyncRequest() { return mqttSync.exchange(false); }
void requestMqttSync() { mqttSync = true; }
