#include "classroom_hardware.h"
#include "window_motion.h"

#include <esp32-hal-rmt.h>
#include <Wire.h>
#include <esp_adc/adc_oneshot.h>
#include <cmath>
#include "classroom_config.h"
#include "MKE_I2C_DHT20/MKE_I2C_DHT20.h"

namespace {
constexpr uint8_t SDA_PIN = 32;
constexpr uint8_t SCL_PIN = 33;
constexpr uint8_t LIGHT_PIN = 34;
constexpr uint8_t TRIG_PIN = 19;
constexpr uint8_t ECHO_PIN = 21;
constexpr uint8_t PIR_PIN = 22;
constexpr uint8_t BUZZER_PIN = 23;
constexpr uint8_t RED_PIN = 25;
constexpr uint8_t GREEN_PIN = 26;
constexpr uint8_t BLUE_PIN = 27;
constexpr uint8_t SERVO_PIN = 18;

constexpr bool RGB_COMMON_ANODE = false;
constexpr bool BUZZER_ACTIVE_HIGH = true;
adc_oneshot_unit_handle_t lightAdc = nullptr;
adc_channel_t lightChannel;

// analogRead returns zero for both a valid endpoint and some driver errors.
bool startLightSensor() {
  adc_oneshot_unit_init_cfg_t config = {};
  if (adc_oneshot_io_to_channel(LIGHT_PIN, &config.unit_id, &lightChannel) != ESP_OK ||
      adc_oneshot_new_unit(&config, &lightAdc) != ESP_OK) return false;
  const adc_oneshot_chan_cfg_t channel = { .atten = ADC_ATTEN_DB_12, .bitwidth = ADC_BITWIDTH_12 };
  if (adc_oneshot_config_channel(lightAdc, lightChannel, &channel) == ESP_OK) return true;
  adc_oneshot_del_unit(lightAdc);
  lightAdc = nullptr;
  return false;
}

constexpr int ADC_MAX = 4095;
#if defined(CLASSROOM_LIGHT_DARK_ADC) && defined(CLASSROOM_LIGHT_BRIGHT_ADC)
constexpr int LIGHT_DARK_ADC = CLASSROOM_LIGHT_DARK_ADC;
constexpr int LIGHT_BRIGHT_ADC = CLASSROOM_LIGHT_BRIGHT_ADC;
constexpr bool LIGHT_CALIBRATED = LIGHT_DARK_ADC >= 0 && LIGHT_DARK_ADC <= ADC_MAX &&
    LIGHT_BRIGHT_ADC >= 0 && LIGHT_BRIGHT_ADC <= ADC_MAX && LIGHT_DARK_ADC != LIGHT_BRIGHT_ADC;
#else
constexpr int LIGHT_DARK_ADC = 0;
constexpr int LIGHT_BRIGHT_ADC = ADC_MAX;
constexpr bool LIGHT_CALIBRATED = false;
#endif

constexpr uint32_t ECHO_TIMEOUT_US = 26000;

constexpr uint8_t RGB_BITS = 8;
// These angles identify dashboard commands, not measured positions.
constexpr unsigned int CLOSED_ANGLE = 0;
constexpr unsigned int OPEN_ANGLE = 50;
rmt_data_t windowFrames[WindowMotion::TOTAL_FRAMES]{};

MKE_I2C_DHT20 dht20;
bool i2cReady = false;
bool rgbReady = false;
bool servoReady = false;
uint32_t dhtTriggeredAt = 0;

uint32_t ledDuty(uint8_t colorChannel, const LightState &state) {
  const unsigned int duty = state.on ? (colorChannel * state.brightness + 50) / 100 : 0;
  return RGB_COMMON_ANODE ? 255 - duty : duty;
}
}

void startHardware() {
  pinMode(BUZZER_PIN, OUTPUT);
  writeBuzzer(false);
  pinMode(TRIG_PIN, OUTPUT);
  digitalWrite(TRIG_PIN, LOW);
  pinMode(ECHO_PIN, INPUT);
  pinMode(PIR_PIN, INPUT_PULLDOWN);
  if (!startLightSensor()) Serial.println("GPIO34 ADC initialization failed.");

  const bool redReady = ledcAttachChannel(RED_PIN, 1000, RGB_BITS, 0);
  const bool greenReady = ledcAttachChannel(GREEN_PIN, 1000, RGB_BITS, 1);
  const bool blueReady = ledcAttachChannel(BLUE_PIN, 1000, RGB_BITS, 2);
  const unsigned int off = RGB_COMMON_ANODE ? 255 : 0;
  const bool redOff = redReady && ledcWrite(RED_PIN, off);
  const bool greenOff = greenReady && ledcWrite(GREEN_PIN, off);
  const bool blueOff = blueReady && ledcWrite(BLUE_PIN, off);
  rgbReady = redOff && greenOff && blueOff;
  if (!rgbReady) Serial.println("Khoi tao PWM RGB that bai.");

  // Boot idle. A finite RMT transmission ends low even if the main loop stalls.
  servoReady = rmtInit(SERVO_PIN, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_1, 1000000) &&
      rmtSetEOT(SERVO_PIN, LOW);
  if (!servoReady) Serial.println("Khoi tao PWM SG90 that bai.");

  i2cReady = Wire.begin(SDA_PIN, SCL_PIN, 100000);
  if (i2cReady) Wire.setTimeOut(25);
  else Serial.println("Khoi tao I2C DHT20 that bai.");
}

bool writeRgb(const LightState &state) {
  if (!rgbReady) return false;
  const bool red = ledcWrite(RED_PIN, ledDuty((state.color >> 16) & 255, state));
  const bool green = ledcWrite(GREEN_PIN, ledDuty((state.color >> 8) & 255, state));
  const bool blue = ledcWrite(BLUE_PIN, ledDuty(state.color & 255, state));
  return red && green && blue;
}

bool writeWindow(bool open) {
  // The asynchronous driver retains the buffer until the last frame is sent.
  if (!servoReady || !rmtTransmitCompleted(SERVO_PIN)) return false;
  for (unsigned i = 0; i < WindowMotion::TOTAL_FRAMES; ++i) {
    const uint16_t high = WindowMotion::pulseUs(open, i);
    windowFrames[i].level0 = 1;
    windowFrames[i].duration0 = high;
    windowFrames[i].level1 = 0;
    windowFrames[i].duration1 = WindowMotion::PERIOD_US - high;
  }
  return rmtWriteAsync(SERVO_PIN, windowFrames, WindowMotion::TOTAL_FRAMES);
}

bool rgbAvailable() {
  return rgbReady;
}

bool servoAvailable() {
  return servoReady;
}

unsigned int windowAngle(bool open) {
  return open ? OPEN_ANGLE : CLOSED_ANGLE;
}

bool writeBuzzer(bool on) {
  digitalWrite(BUZZER_PIN, on == BUZZER_ACTIVE_HIGH ? HIGH : LOW);
  return on;
}

bool pirDetected() {
  return digitalRead(PIR_PIN) == HIGH;
}

int readLightAdc() {
  if (!lightAdc) return -1;
  constexpr int samples = 16;
  unsigned int total = 0;
  for (int i = 0; i < samples; ++i) {
    int raw;
    if (adc_oneshot_read(lightAdc, lightChannel, &raw) != ESP_OK) return -1;
    total += raw;
  }
  return (total + samples / 2) / samples;
}

int lightPercent(int raw) {
  const int dark = LIGHT_CALIBRATED ? LIGHT_DARK_ADC : 0;
  const int bright = LIGHT_CALIBRATED ? LIGHT_BRIGHT_ADC : ADC_MAX;
  const long percent = map(raw, dark, bright, 0, 100);
  return constrain(percent, 0L, 100L);
}

bool isLightCalibrated() {
  return LIGHT_CALIBRATED;
}

DistanceReading readDistance() {
  if (digitalRead(ECHO_PIN) == HIGH) return {DistanceStatus::HIGH_BEFORE_TRIGGER, 0, NAN};
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);

  const uint32_t triggerEndedAt = micros();
  while (digitalRead(ECHO_PIN) == LOW) {
    if (micros() - triggerEndedAt >= ECHO_TIMEOUT_US) return {DistanceStatus::NO_RISE, 0, NAN};
  }
  const uint32_t riseAt = micros();
  while (digitalRead(ECHO_PIN) == HIGH) {
    if (micros() - triggerEndedAt >= ECHO_TIMEOUT_US) return {DistanceStatus::NO_FALL, 0, NAN};
  }
  const uint32_t echoUs = micros() - riseAt;
  const float distance = echoUs * 0.01715f;
  if (distance < 2 || distance > 400) return {DistanceStatus::OUT_OF_RANGE, echoUs, NAN};
  return {DistanceStatus::OK, echoUs, distance};
}

const char *distanceStatusName(DistanceStatus status) {
  switch (status) {
    case DistanceStatus::HIGH_BEFORE_TRIGGER: return "HIGH_BEFORE_TRIGGER";
    case DistanceStatus::NO_RISE: return "NO_RISE";
    case DistanceStatus::NO_FALL: return "NO_FALL";
    case DistanceStatus::OUT_OF_RANGE: return "OUT_OF_RANGE";
    case DistanceStatus::OK: return "OK";
  }
  return "OUT_OF_RANGE";
}

bool beginEnvironmentSample() {
  if (!i2cReady || dht20.requestData() != 0) return false;
  dhtTriggeredAt = millis();
  return true;
}

bool environmentSamplePending() {
  const uint32_t elapsed = millis() - dhtTriggeredAt;
  return elapsed < 85 || (elapsed < 300 && dht20.isMeasuring());
}

bool readEnvironment(float &temperature, float &humidity) {
  if (dht20.isMeasuring() || dht20.readData() < 0 || dht20.convert() != MKE_I2C_DHT20_OK) return false;
  temperature = dht20.getTemperature();
  humidity = dht20.getHumidity();
  return std::isfinite(temperature) && temperature >= -40 && temperature <= 80 &&
         std::isfinite(humidity) && humidity >= 0 && humidity <= 100;
}
