import { useFrame } from "@react-three/fiber";
import type { JSX } from "react";

import { timedFrame } from "../perf/probe";
import { dampProductScroll } from "../productScroll";
import { usePhoneLayout } from "../responsive";
import { FmcDevice } from "./FmcDevice";
import type { FmcId } from "./FmcDevice";

/**
 * The V2 paired-teardown stage — both explodable devices on one canvas,
 * opened by one scrub.
 *
 * On the long products page this is §4's whole stage: the section narrates
 * FMC920's three layers and then Galileosky 10's, and `pairShow.owner`
 * says which device the current step belongs to — only that device ghosts
 * its un-narrated parts, so the other simply stands open beside it.
 *
 * On PHONES only ONE device mounts (the `own` prop); the DOM shows the
 * sibling as its baked poster. A phone never runs two exploded models.
 *
 * SYNC: `PairDriver` damps the runway scrub ONCE per frame (frame
 * callbacks run in mount order, so it lands before both children), and
 * both mounts read the already-damped value (`externallyDamped`) — two
 * devices cannot disagree about where the teardown is, and the scrub is
 * never double-stepped.
 */

/** Who stands beside whom. */
export const PAIR_SIBLING: Record<FmcId, FmcId> = {
  fmc920: "galileosky10",
  galileosky10: "fmc920",
};

function PairDriver(): null {
  useFrame(
    timedFrame("frame:pair", (_, dt) => {
      dampProductScroll(dt);
    }),
  );
  return null;
}

export function PairStage({ own }: { own: FmcId }): JSX.Element {
  const phone = usePhoneLayout();
  const sibling = PAIR_SIBLING[own];

  /* NO locale factor on these offsets. The CameraRig already mirrors its
     pose for LTR, which flips how world-x maps to the screen — so constant
     world positions land mirrored by themselves: the OWN device stays the
     one nearer the card and the sibling stays on the open side in both
     locales. Multiplying by a locale sign here DOUBLE-mirrors (measured:
     the EN sibling landed behind the step card). */
  return (
    <>
      <PairDriver />
      <group position={[phone ? 0 : 0.5, 0, 0]}>
        <FmcDevice id={own} showChips={false} externallyDamped focusable />
      </group>
      {!phone && (
        <group position={[-0.95, -0.05, -0.5]} scale={0.66}>
          <FmcDevice id={sibling} showChips={false} externallyDamped stageGlow={false} focusable />
        </group>
      )}
    </>
  );
}
