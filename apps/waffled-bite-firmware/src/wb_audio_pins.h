// The board's speaker path (Elecrow CrowPanel Advanced 7", vendor pins,
// hardware-verified): I2S TX into the NS4168 amplifier. Shared by the Bite's
// sound machine (wb_audio_esp32.cpp) and the voice lab's reply player.
#pragma once
#if defined(ARDUINO)

#include "driver/gpio.h"
#include "driver/i2s_std.h"

#define WB_AUDIO_LRCLK GPIO_NUM_21
#define WB_AUDIO_BCLK GPIO_NUM_22
#define WB_AUDIO_DOUT GPIO_NUM_23
#define WB_AUDIO_CTRL GPIO_NUM_30 // NS4168 enable — see WB_AUDIO_AMP_ON_LEVEL

// The amplifier enable on this board is ACTIVE LOW: driving GPIO30 low turns
// the amp ON. Established empirically on real hardware, not from a datasheet,
// because it is the opposite of what the pin name suggests. Getting this
// backwards is silent: everything initialises with ESP_OK and nothing plays.
#define WB_AUDIO_AMP_ON_LEVEL 0

// 16-bit stereo Philips I2S at `rateHz`, no MCLK (an amp, not a codec). Filled
// field by field rather than through I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG: those
// macros use designated initializers, a GNU extension in C++ whose failure mode
// is a confusing compile error.
inline i2s_std_config_t wb_audio_std_tx_config(uint32_t rateHz)
{
  i2s_std_config_t cfg = {};
  cfg.clk_cfg.sample_rate_hz = rateHz;
  cfg.clk_cfg.clk_src = I2S_CLK_SRC_DEFAULT;
  cfg.clk_cfg.mclk_multiple = I2S_MCLK_MULTIPLE_256;

  cfg.slot_cfg.data_bit_width = I2S_DATA_BIT_WIDTH_16BIT;
  cfg.slot_cfg.slot_bit_width = I2S_SLOT_BIT_WIDTH_AUTO;
  cfg.slot_cfg.slot_mode = I2S_SLOT_MODE_STEREO;
  cfg.slot_cfg.slot_mask = I2S_STD_SLOT_BOTH;
  cfg.slot_cfg.ws_width = 16;
  cfg.slot_cfg.ws_pol = false;
  cfg.slot_cfg.bit_shift = true; // Philips
  cfg.slot_cfg.left_align = true;
  cfg.slot_cfg.big_endian = false;
  cfg.slot_cfg.bit_order_lsb = false;

  cfg.gpio_cfg.mclk = I2S_GPIO_UNUSED;
  cfg.gpio_cfg.bclk = WB_AUDIO_BCLK;
  cfg.gpio_cfg.ws = WB_AUDIO_LRCLK;
  cfg.gpio_cfg.dout = WB_AUDIO_DOUT;
  cfg.gpio_cfg.din = I2S_GPIO_UNUSED;
  cfg.gpio_cfg.invert_flags.mclk_inv = false;
  cfg.gpio_cfg.invert_flags.bclk_inv = false;
  cfg.gpio_cfg.invert_flags.ws_inv = false;
  return cfg;
}

inline void wb_audio_amp_pin_init()
{
  gpio_config_t io = {};
  io.pin_bit_mask = 1ULL << (int)WB_AUDIO_CTRL;
  io.mode = GPIO_MODE_OUTPUT;
  io.pull_up_en = GPIO_PULLUP_DISABLE;
  io.pull_down_en = GPIO_PULLDOWN_DISABLE;
  io.intr_type = GPIO_INTR_DISABLE;
  gpio_config(&io);
}

inline void wb_audio_amp(bool on)
{
  gpio_set_level(WB_AUDIO_CTRL, on ? WB_AUDIO_AMP_ON_LEVEL : !WB_AUDIO_AMP_ON_LEVEL);
}

#endif
