#include <Wire.h>
#include <driver/gpio.h>
#include <DHT20.h>

constexpr int LIGHT_PIN = 34;
constexpr int BUZZER_PIN = 23;
constexpr int TRIG_PIN = 19;
constexpr gpio_num_t ECHO_PIN = GPIO_NUM_21;  // Level-shift 5 V Echo before connecting to ESP32.
constexpr int DHT_A = 32;
constexpr int DHT_B = 33;

constexpr int PIR_PIN = 22;
constexpr gpio_num_t SERVO_PIN = GPIO_NUM_18;
constexpr int RGB_PINS[] = {25, 26, 27};
constexpr bool COMMON_ANODE = false;

DHT20 dht;
bool dhtReady = false;

bool findDht(int sda, int scl) {
  if (!Wire.begin(sda, scl, 100000)) return false;
  if (!dht.begin()) {
    Wire.end();
    return false;
  }
  Serial.printf("I2C 0x38 found: SDA=%d SCL=%d\n", sda, scl);
  return true;
}

void readClimate() {
  if (!dhtReady) {
    dhtReady = findDht(DHT_A, DHT_B) || findDht(DHT_B, DHT_A);
    if (!dhtReady) {
      Serial.println("DHT20: no response at 0x38 on GPIO32/33. Check model and wiring.");
      return;
    }
  }
  int status = dht.read();
  if (status == DHT20_OK) {
    Serial.printf("DHT20: %.1f C, %.1f %% RH\n", dht.getTemperature(), dht.getHumidity());
  } else {
    Serial.printf("DHT20: read error %d\n", status);
    Wire.end();
    dhtReady = false;
  }
}

constexpr unsigned long TIMEOUT_US = 30000;

bool waitForLevel(gpio_num_t pin, int level) {
  unsigned long start = micros();
  while (gpio_get_level(pin) != level) {
    if (micros() - start >= TIMEOUT_US) return false;
  }
  return true;
}

void readDistance() {
  if (digitalRead(ECHO_PIN) == HIGH) {
    Serial.println("HIGH_BEFORE_TRIGGER: ECHO already high, trigger skipped.");
    return;
  }
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(12);
  digitalWrite(TRIG_PIN, LOW);

  if (!waitForLevel(ECHO_PIN, HIGH)) {
    Serial.println("NO_RISE: ECHO stayed low for 30 ms.");
    return;
  }
  unsigned long rise = micros();
  if (!waitForLevel(ECHO_PIN, LOW)) {
    Serial.println("NO_FALL: ECHO remained high for at least 30 ms.");
    return;
  }
  unsigned long width = micros() - rise;
  float cm = width * 0.0343f / 2;
  Serial.printf("%s: %lu us, %.1f cm\n", cm >= 2 && cm <= 400 ? "OK" : "OUT_OF_RANGE", width, cm);
}

void testRgb() {
  const char *colors[] = {"red", "green", "blue"};
  for (int i = 0; i < 3; ++i) {
    Serial.printf("RGB: %s on GPIO%d\n", colors[i], RGB_PINS[i]);
    pinMode(RGB_PINS[i], OUTPUT);
    digitalWrite(RGB_PINS[i], COMMON_ANODE ? LOW : HIGH);
    delay(1000);
    pinMode(RGB_PINS[i], INPUT);
  }
}

void testServo() {
  if (!ledcAttach(SERVO_PIN, 50, 14)) {
    Serial.println("Servo: PWM setup failed");
    return;
  }
  // Read the pad without disconnecting its LEDC output.
  bool canRead = gpio_input_enable(SERVO_PIN) == ESP_OK;
  // 50 Hz is a 20000 us period. Keep the test near center.
  for (unsigned pulse : {1500, 1300, 1700, 1500}) {
    if (!ledcWrite(SERVO_PIN, (pulse * 16384 + 10000) / 20000)) {
      Serial.println("Servo: PWM write failed");
      break;
    }
    Serial.printf("Servo: PWM %u us\n", pulse);
    delay(100);
    if (canRead && waitForLevel(SERVO_PIN, LOW) && waitForLevel(SERVO_PIN, HIGH)) {
      unsigned long start = micros();
      if (waitForLevel(SERVO_PIN, LOW)) {
        unsigned long width = micros() - start;
        if (waitForLevel(SERVO_PIN, HIGH)) {
          Serial.printf("Servo: measured high %lu us, period %lu us\n", width, micros() - start);
          delay(660);
          continue;
        }
      }
    }
    Serial.println("Servo: cannot read a full cycle on D18");
    delay(660);
  }
  ledcDetach(SERVO_PIN);
  pinMode(SERVO_PIN, INPUT);
}

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  pinMode(TRIG_PIN, OUTPUT);
  digitalWrite(TRIG_PIN, LOW);
  pinMode(ECHO_PIN, INPUT_PULLDOWN);
  pinMode(BUZZER_PIN, INPUT);
  pinMode(PIR_PIN, INPUT_PULLDOWN);
  pinMode(SERVO_PIN, INPUT);
  for (int pin : RGB_PINS) pinMode(pin, INPUT);
  delay(1500);
  Serial.println("Commands: b buzzer, r RGB, s servo, a all outputs once");
}

void loop() {
  unsigned int sum = 0;
  for (int i = 0; i < 16; ++i) {
    sum += analogRead(LIGHT_PIN);
    delay(2);
  }
  Serial.printf("\nLight: ADC %u/4095 (cover and uncover the sensor)\n", (sum + 8) / 16);
  readClimate();
  Serial.print("Sonar: ");
  readDistance();
  int pir = digitalRead(PIR_PIN);
  Serial.printf("PIR: %d\n", pir);
  unsigned long start = millis();
  while (millis() - start < 2200) {
    int current = digitalRead(PIR_PIN);
    if (current != pir) {
      pir = current;
      Serial.printf("PIR: %d\n", pir);
    }
    int command = Serial.read();
    if (command == 'b' || command == 'a') {
      // Try both polarities for active modules, then a tone for passive ones.
      pinMode(BUZZER_PIN, OUTPUT);
      digitalWrite(BUZZER_PIN, HIGH);
      delay(200);
      digitalWrite(BUZZER_PIN, LOW);
      delay(200);
      tone(BUZZER_PIN, 2000);
      delay(250);
      noTone(BUZZER_PIN);
      delay(20);
      pinMode(BUZZER_PIN, INPUT);
      Serial.println("Buzzer: test sent on GPIO23. Confirm by ear.");
    }
    if (command == 'r' || command == 'a') testRgb();
    if (command == 's' || command == 'a') testServo();
    delay(10);
  }
}
