#pragma once

#include <stdint.h>

// Continuous rotation: pulse width selects direction, frame count limits travel.
namespace WindowMotion {
constexpr uint16_t PERIOD_US = 20000;
constexpr uint16_t STOP_US = 1500;
constexpr uint16_t SPEED_US = 80;
constexpr unsigned MOVE_FRAMES = 14; // 280 ms in either direction, approximate travel under load.
constexpr unsigned BRAKE_FRAMES = 5;
constexpr unsigned TOTAL_FRAMES = MOVE_FRAMES + BRAKE_FRAMES;

constexpr uint16_t pulseUs(bool open, unsigned frame) {
  if (frame >= TOTAL_FRAMES) return 0;
  if (frame >= MOVE_FRAMES) return STOP_US;
  return open ? STOP_US + SPEED_US : STOP_US - SPEED_US;
}
}
