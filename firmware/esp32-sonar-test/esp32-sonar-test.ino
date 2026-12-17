// HC-SR04: level-shift the 5 V ECHO signal before connecting it to GPIO21.
constexpr int TRIG_PIN = 19;
constexpr int ECHO_PIN = 21;
constexpr unsigned long TIMEOUT_US = 30000;

bool waitForLevel(int level) {
  unsigned long start = micros();
  while (digitalRead(ECHO_PIN) != level) {
    if (micros() - start >= TIMEOUT_US) return false;
  }
  return true;
}

void measureDistance() {
  if (digitalRead(ECHO_PIN) == HIGH) {
    Serial.println("HIGH_BEFORE_TRIGGER: ECHO already high, trigger skipped.");
    return;
  }
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(12);
  digitalWrite(TRIG_PIN, LOW);

  if (!waitForLevel(HIGH)) {
    Serial.println("NO_RISE: ECHO stayed low for 30 ms.");
    return;
  }
  unsigned long rise = micros();
  if (!waitForLevel(LOW)) {
    Serial.println("NO_FALL: ECHO remained high for at least 30 ms.");
    return;
  }
  unsigned long width = micros() - rise;
  float cm = width * 0.0343f / 2;
  Serial.printf("%s: %lu us, %.1f cm\n", cm >= 2 && cm <= 400 ? "OK" : "OUT_OF_RANGE", width, cm);
}

// Disconnect the sensor completely and jumper D19 to D21 before this test.
void checkJumper() {
  bool passed = true;
  for (int level : {LOW, HIGH, LOW}) {
    digitalWrite(TRIG_PIN, level);
    delayMicroseconds(50);
    if (digitalRead(ECHO_PIN) != level) passed = false;
  }
  Serial.println(passed ? "LOOPBACK PASS" : "LOOPBACK FAIL");
}

void setup() {
  Serial.begin(115200);
  pinMode(ECHO_PIN, INPUT_PULLDOWN);
  pinMode(TRIG_PIN, OUTPUT);
  digitalWrite(TRIG_PIN, LOW);
  delay(500);
  Serial.println("TRIG 19 / ECHO 21. Send t for 10 readings with level-shifted ECHO.");
  Serial.println("Send l only with sensor removed and D19 jumpered to D21.");
}

void loop() {
  int command = Serial.read();
  if (command == 't') {
    for (int sample = 1; sample <= 10; ++sample) {
      Serial.printf("%d/10 ", sample);
      measureDistance();
      delay(500);
    }
  } else if (command == 'l') {
    checkJumper();
  }
  delay(10);
}
