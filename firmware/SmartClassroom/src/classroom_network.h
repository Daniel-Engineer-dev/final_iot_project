#pragma once
#include <stdint.h>

struct CommandMessage {
  bool security;
  char payload[256];
};

void connectWifi(const char *deviceId, const char *offlineMessage);
void maintainConnection(uint32_t now);
bool publishMqtt(const char *topic, const char *payload, bool retain = false);
bool readMqttCommand(CommandMessage &message);
bool mqttIsReady();
bool mqttNeedsSync();
bool takeMqttSyncRequest();
void requestMqttSync();
