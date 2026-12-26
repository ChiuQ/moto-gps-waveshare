#pragma once

#include "moto_nav_ui.h"
#include "nav_core/nav_core.hpp"

#include <string>

namespace moto::nav {

// Deterministic bridge between the shared navigation model and the shared
// LVGL view. The char pointers in ui_state() remain valid until the next
// update() call or destruction of this presenter.
class NavPresenter {
 public:
  NavPresenter();
  NavPresenter(const NavPresenter&) = delete;
  NavPresenter& operator=(const NavPresenter&) = delete;
  NavPresenter(NavPresenter&&) = delete;
  NavPresenter& operator=(NavPresenter&&) = delete;

  void update(const NavSnapshot& snapshot);
  // Distance and moving-time totals are integrated on every incoming speed
  // report by the bridge so LVGL render coalescing cannot drop samples.
  void set_drive_totals(double distance_m, double moving_s) noexcept;
  [[nodiscard]] const moto_ui_state_t& ui_state() const;

  // Applies the last mapped state to the platform-independent LVGL UI API.
  // LVGL initialization remains the responsibility of the platform adapter.
  void apply_to_lvgl() const;

 private:
  std::string road_name_;
  std::string next_road_name_;
  std::string instruction_;
  double drive_distance_m_ = 0.0;
  double drive_moving_s_ = 0.0;
  moto_ui_state_t ui_state_{};
};

}  // namespace moto::nav
