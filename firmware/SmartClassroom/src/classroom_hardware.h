#pragma once

#include <Arduino.h>

struct LightState {
  bool on = false;
  uint32_t color = 0x23c6a6;
  uint8_t brightness = 60;
};

struct SecurityState {
  bool armed = false;
  bool motion = false;
  bool buzzer = false;
  bool ready = false;
};

enum class DistanceStatus {
  HIGH_BEFORE_TRIGGER,
  NO_RISE,
  NO_FALL,
  OUT_OF_RANGE,
  OK
};

struct DistanceReading {
  DistanceStatus status;
  uint32_t echoUs;
  float cm;
};

void startHardware();
bool writeRgb(const LightState &state);
bool writeWindow(bool open);
bool rgbAvailable();
bool servoAvailable();
unsigned int windowAngle(bool open);
bool writeBuzzer(bool on);
bool pirDetected();
int readLightAdc();
int lightPercent(int raw);
bool isLightCalibrated();
DistanceReading readDistance();
const char *distanceStatusName(DistanceStatus status);
bool beginEnvironmentSample();
bool environmentSamplePending();
bool readEnvironment(float &temperature, float &humidity);
