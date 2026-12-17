#include <cassert>
#include "../firmware/SmartClassroom/src/window_motion.h"

int main() {
  using namespace WindowMotion;
  static_assert(PERIOD_US == 20000);
  static_assert(MOVE_FRAMES > 0 && MOVE_FRAMES * PERIOD_US <= 500000);
  static_assert(BRAKE_FRAMES >= 3);
  for (unsigned frame = 0; frame < MOVE_FRAMES; ++frame) {
    const auto opening = pulseUs(true, frame);
    const auto closing = pulseUs(false, frame);
    assert(opening > STOP_US && closing < STOP_US);
    assert(opening + closing == 2 * STOP_US);
  }
  for (unsigned frame = MOVE_FRAMES; frame < TOTAL_FRAMES; ++frame) {
    assert(pulseUs(true, frame) == 1500);
    assert(pulseUs(false, frame) == 1500);
  }
  assert(pulseUs(true, TOTAL_FRAMES) == 0);
  assert(pulseUs(false, TOTAL_FRAMES) == 0);
}
