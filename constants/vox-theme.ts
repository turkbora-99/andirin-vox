export const Vox = {
  background: "#071018",
  surface: "#0E1A24",
  raised: "#12222D",
  elevated: "#172B36",
  border: "#20323D",
  text: "#EAF4F6",
  muted: "#89A0AA",
  dim: "#526872",
  cyan: "#37E6D0",
  lime: "#D9F26B",
  amber: "#F4B85B",
  coral: "#FF6B63",
  green: "#53DEA2",
  mapInk: "#163328",
} as const;

export const RadioStateColor = {
  IDLE: Vox.cyan,
  TRANSMITTING: Vox.coral,
  RECEIVING: Vox.green,
  CHANNEL_BUSY: Vox.amber,
  CONNECTING: Vox.amber,
  ERROR: Vox.coral,
  WARNING: Vox.amber,
} as const;
