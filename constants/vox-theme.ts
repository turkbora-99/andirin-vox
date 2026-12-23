export const Vox = {
  background: "#071018",
  surface: "#0E1A24",
  raised: "#12222D",
  elevated: "#172B36",
  border: "#20323D",
  text: "#EAF4F6",
  muted: "#A4B6BE",
  dim: "#718690",
  cyan: "#37E6D0",
  lime: "#D9F26B",
  amber: "#F4B85B",
  coral: "#FF6B63",
  green: "#53DEA2",
  mapInk: "#163328",
} as const;

export const VoxSpace = { xxs: 4, xs: 8, sm: 12, md: 16, lg: 24, xl: 32 } as const;
export const VoxRadius = { control: 10, badge: 14, card: 18, capsule: 999 } as const;
export const VoxType = { micro: 9, caption: 11, body: 14, section: 16, screen: 20, metric: 24 } as const;

export const RadioStateColor = {
  IDLE: Vox.lime,
  TRANSMITTING: Vox.coral,
  RECEIVING: Vox.green,
  CHANNEL_BUSY: Vox.amber,
  CONNECTING: Vox.amber,
  ERROR: Vox.coral,
  WARNING: Vox.amber,
} as const;
