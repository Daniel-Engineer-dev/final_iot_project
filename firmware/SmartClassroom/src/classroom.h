#pragma once
#include <Arduino.h>

void startClassroom();
void maintainConnection(uint32_t now);
void processCommand();
void monitorMotion(uint32_t now);
void syncDevices(uint32_t now);
void sampleSensors(uint32_t now);
