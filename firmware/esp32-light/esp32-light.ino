constexpr int LIGHT_PIN = 34;
constexpr int SAMPLES = 16;

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
}

void loop() {
  unsigned int sum = 0;
  for (int i = 0; i < SAMPLES; ++i) {
    sum += analogRead(LIGHT_PIN);
    delay(2);
  }
  Serial.println((sum + SAMPLES / 2) / SAMPLES);
  delay(500 - SAMPLES * 2);
}
