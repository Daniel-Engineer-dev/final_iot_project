#include "src/classroom.h"
#include "src/classroom_network.h"

void setup() {
  startClassroom();       // Serial, GPIO, Wi-Fi
}

void loop() {
  const uint32_t now = millis();
  maintainConnection(now); // Kết nối lại Wi-Fi và MQTT khi cần
  processCommand();        // LED, cửa sổ và chế độ giám sát
  monitorMotion(now);      // PIR và còi hoạt động cả khi mất mạng
  syncDevices(now);        // Báo trạng thái thiết bị cho Node-RED
  sampleSensors(now);      // DHT20, quang trở và HC-SR04
  delay(5);
}
