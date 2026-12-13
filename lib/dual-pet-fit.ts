/**
 * Clothing silhouette and hand geometry in 96px sprite coordinates.
 *
 * The 384px part canvases include transparent padding. On desktop the old
 * holding pose moved the whole 96px canvas, so the two pets overlapped by more
 * than half a body before their real hands met. These measurements let the
 * artwork slide inside its own box: the body edge stops at screen centre and
 * only the genuine drawn hands touch.
 */
export type ClothingFit = { leftPad: number; rightPad: number; handLeft: number; handRight: number };

export const CLOTHING_FIT: Record<string, ClothingFit> = {
  "01": { leftPad: 16.00, rightPad: 29.75, handLeft: 20.81, handRight: 61.33 },
  "02": { leftPad: 16.50, rightPad: 30.00, handLeft: 21.43, handRight: 61.06 },
  "03": { leftPad: 16.50, rightPad: 30.00, handLeft: 21.10, handRight: 61.08 },
  "04": { leftPad: 16.75, rightPad: 30.75, handLeft: 21.17, handRight: 60.53 },
  "05": { leftPad: 16.75, rightPad: 30.25, handLeft: 21.46, handRight: 60.80 },
  "06": { leftPad: 16.25, rightPad: 29.50, handLeft: 21.09, handRight: 61.56 },
  "07": { leftPad: 17.00, rightPad: 30.00, handLeft: 21.13, handRight: 61.56 },
  "08": { leftPad: 13.50, rightPad: 25.75, handLeft: 20.72, handRight: 61.57 },
  "09": { leftPad: 14.75, rightPad: 26.00, handLeft: 21.06, handRight: 61.30 },
  "10": { leftPad: 0.00, rightPad: 12.00, handLeft: 35.41, handRight: 46.90 },
  "11": { leftPad: 6.25, rightPad: 19.50, handLeft: 10.09, handRight: 72.35 },
  "12": { leftPad: 17.00, rightPad: 30.50, handLeft: 21.56, handRight: 60.71 },
};

export function clothingFit(id: string): ClothingFit {
  return CLOTHING_FIT[id] ?? CLOTHING_FIT["01"];
}

/** Handhold geometry for one pair. Body overlap is kept as small as possible;
 *  only the real hand line art is allowed to meet. Outfit 10 has both hands
 *  near the waist, so its overlap is capped rather than swallowing the body. */
export function holdingGeometry(roleClothing: string, userClothing: string) {
  const role = clothingFit(roleClothing);
  const user = clothingFit(userClothing);
  // Positive shifts move each artwork toward the centre inside its own box.
  const roleShift = role.rightPad;
  const userShift = -user.leftPad;
  const roleHandMargin = 96 - (role.handRight + role.rightPad);
  const userHandMargin = user.handLeft - user.leftPad;
  const tangentGap = -(roleHandMargin + userHandMargin - 8.4);
  const gap = Math.max(-18, Math.min(2, tangentGap));
  return { roleShift, userShift, gap, userHandLeft: user.handLeft, userHandX: user.handLeft / 96, roleHandX: role.handRight / 96, handY: .80 };
}
