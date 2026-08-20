export type Framebuffer = Uint8Array; // 160*144*4 RGBA
export const FB_W = 160;
export const FB_H = 144;
export function createFramebuffer(): Uint8Array { return new Uint8Array(FB_W * FB_H * 4); }
