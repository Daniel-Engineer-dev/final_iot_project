#pragma once

constexpr char WIFI_SSID[] = "";
constexpr char WIFI_PASSWORD[] = "";
constexpr char MQTT_HOST[] = "";
constexpr uint16_t MQTT_PORT = 1883;
constexpr char MQTT_USERNAME[] = "cb1-device";
constexpr char MQTT_PASSWORD[] = "";

// Enable after wiring the light sensor and the level-shifted HC-SR04 ECHO.
#define ENABLE_ROOM_SENSORS 0
