import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { JSX } from "react";

import { FLEET_TOUR } from "../content";
import type { FleetStop } from "../content";
import { attachFleetTour, FLEET_SHOW, FLEET_STOPS, getFleetIndex, subscribeFleet } from "../fleetTour";
import type { FleetHandle } from "../fleetTour";
import { useLocale } from "../locale";
import type { Locale } from "../locale";
import { usePhoneLayout } from "../responsive";
import { hrefFor } from "../router";
import { BUS, PARTS } from "../three/fleetGeometry";

/**
 * Home Act 3 — the connected-bus tour's DOM (Gate 12).
 *
 * LIVE (`live`: motion allowed, GL alive): a head block, then a runway
 * whose 100lvh child is `position: sticky`. The card and the stop rail
 * live in that pin, so they move ONLY by native scrolling — nothing here
 * ever writes a transform, or any style, per frame. The single scroll
 * consequence is the integer stop index from fleetTour (eight React
 * renders for a full pass), which swaps the card's text and the rail's
 * state.
 *
 * STATIC (reduced motion, failed GL): no runway and no canvas work — our
 * own side-view drawing of the same bus with numbered markers, and all
 * eight stops as plain cards with identical text. Same facts, same
 * SAMPLE DATA labelling.
 */
export function FleetTour({ live }: { live: boolean }): JSX.Element {
  const l = useLocale();
  return (
    <section className={`home-fleet${live ? "" : " is-static"}`} aria-labelledby="fleet-h2">
      <div className="fleet-head">
        {/* Gate 13: each line has its own plain wrapper. While the tour is
            live, fleetTour fades the WRAPPER as the line nears the fixed
            top chrome; the line keeps its one-shot .reveal, whose opacity
            transition would otherwise animate (and lag) every write. */}
        <div className="fleet-head-line">
          <p className="kicker mono reveal" dir="ltr">
            {FLEET_TOUR.kicker}
          </p>
        </div>
        <div className="fleet-head-line">
          <h2 id="fleet-h2" className="reveal">
            {FLEET_TOUR.h2[l]}
          </h2>
        </div>
        <div className="fleet-head-line">
          <p className="lead reveal">{FLEET_TOUR.lead[l]}</p>
        </div>
      </div>
      {live ? <FleetLive l={l} /> : <FleetStatic l={l} />}
    </section>
  );
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

/* Gate 13 Part 2 (owner decision): on phones ≤760px tall the live card
   folds the SAMPLE DATA block into its labelled row, so the bus keeps its
   band. The badge stays on that row and becomes the toggle; a tap opens
   the note and the rows together. */
const shortPhoneQuery =
  typeof window === "undefined"
    ? null
    : window.matchMedia("(max-width: 767px) and (max-height: 760px)");

function useShortPhone(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      shortPhoneQuery?.addEventListener("change", onChange);
      return () => {
        shortPhoneQuery?.removeEventListener("change", onChange);
      };
    },
    () => shortPhoneQuery?.matches ?? false,
    () => false,
  );
}

/** The illustrative-values block. The badge is on EVERY render of it and
 *  the note always travels with the rows — a value is never readable
 *  without the disclaimer. `fold` (live card, short phones) shows the
 *  badge alone until it is tapped open. */
function SampleBlock({
  stop,
  l,
  fold,
}: {
  stop: FleetStop;
  l: Locale;
  fold?: { open: boolean; toggle: () => void };
}): JSX.Element {
  const shut = fold !== undefined && !fold.open;
  const tag = (
    <span className="fleet-sample-tag mono" dir="ltr">
      {FLEET_TOUR.sampleTag}
    </span>
  );
  return (
    <div className={`fleet-sample${shut ? " is-shut" : ""}`}>
      <p className="fleet-sample-head">
        {fold === undefined ? (
          tag
        ) : (
          <button
            type="button"
            className="fleet-sample-toggle"
            aria-expanded={fold.open}
            aria-controls="fleet-sample-note fleet-sample-rows"
            onClick={fold.toggle}
          >
            {tag}
          </button>
        )}
        <span
          className="fleet-sample-note"
          id={fold === undefined ? undefined : "fleet-sample-note"}
          hidden={shut}
        >
          {FLEET_TOUR.sampleNote[l]}
        </span>
      </p>
      <dl className="fleet-rows" id={fold === undefined ? undefined : "fleet-sample-rows"} hidden={shut}>
        {stop.samples.map((row) => (
          <div className="fleet-row" key={row.label.en}>
            <dt>{row.label[l]}</dt>
            <dd>{row.value[l]}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Links({ l }: { l: Locale }): JSX.Element {
  const { details, ask } = FLEET_TOUR.links;
  return (
    <p className="fleet-links">
      <a className="btn primary" href={hrefFor(details.route)}>
        {details.label[l]}
      </a>
      <a className="btn" href={hrefFor(ask.route)}>
        {ask.label[l]}
      </a>
    </p>
  );
}

function FleetLive({ l }: { l: Locale }): JSX.Element {
  const phone = usePhoneLayout();
  const short = useShortPhone();
  const [sampleOpen, setSampleOpen] = useState(false);
  const runwayRef = useRef<HTMLDivElement | null>(null);
  const pinRef = useRef<HTMLDivElement | null>(null);
  const handle = useRef<FleetHandle | null>(null);
  const index = useSyncExternalStore(subscribeFleet, getFleetIndex, () => 0);

  useEffect(() => {
    const runway = runwayRef.current;
    const pin = pinRef.current;
    const section = runway?.closest<HTMLElement>(".home-fleet") ?? null;
    if (runway === null || pin === null || section === null) return undefined;
    // The head is FleetTour's (it renders in both modes); the live tour fades it.
    const head = Array.from(section.querySelectorAll<HTMLElement>(".fleet-head-line"));
    const h = attachFleetTour(section, runway, pin, head);
    handle.current = h;
    void document.fonts?.ready.then(h.remeasure);
    return () => {
      h.detach();
      handle.current = null;
    };
  }, []);

  // The stop length differs per layout — re-snap the runway on a flip.
  useEffect(() => {
    handle.current?.remeasure();
  }, [phone]);

  const stop = FLEET_TOUR.stops[index] ?? FLEET_TOUR.stops[0];
  const per = phone ? FLEET_SHOW.stopPhone : FLEET_SHOW.stopDesktop;

  return (
    <div
      className="fleet-runway"
      ref={runwayRef}
      style={{ height: `${String(FLEET_STOPS * per + 100)}lvh` }}
    >
      <div className="fleet-pin" ref={pinRef}>
        <article className="fleet-card" aria-labelledby="fleet-stop-title">
          <p className="fleet-card-top">
            <span className="fleet-count mono" dir="ltr">
              STOP {pad2(index + 1)} / {pad2(FLEET_STOPS)}
            </span>
            <span className="fleet-tag mono" dir="ltr">
              {stop.tag}
            </span>
          </p>
          <h3 id="fleet-stop-title" className="fleet-title">
            {stop.title[l]}
          </h3>
          <p className="fleet-body">{stop.body[l]}</p>
          <SampleBlock
            stop={stop}
            l={l}
            fold={
              short
                ? {
                    open: sampleOpen,
                    toggle: () => {
                      setSampleOpen((o) => !o);
                    },
                  }
                : undefined
            }
          />
          <Links l={l} />
        </article>

        {phone ? (
          /* Compact rail: eight 44px targets cannot fit a phone's width
             (they measured ~33px), so the phone steps with two real 44×44
             buttons and the eight bars become a visual progress strip. */
          <nav className="fleet-rail is-compact" aria-label={l === "ar" ? "محطات الجولة" : "Tour stops"}>
            <button
              type="button"
              className="fleet-step"
              aria-label={l === "ar" ? "المحطة السابقة" : "Previous stop"}
              disabled={index === 0}
              onClick={() => {
                handle.current?.scrollToStop(Math.max(0, index - 1));
              }}
            >
              <span aria-hidden="true">{l === "ar" ? "›" : "‹"}</span>
            </button>
            <p className="fleet-rail-count mono" dir="ltr">
              {pad2(index + 1)} / {pad2(FLEET_STOPS)}
            </p>
            <span className="fleet-strip" aria-hidden="true">
              {FLEET_TOUR.stops.map((s, i) => (
                <span key={s.id} className={`fleet-rail-bar${i <= index ? " is-on" : ""}`} />
              ))}
            </span>
            <button
              type="button"
              className="fleet-step"
              aria-label={l === "ar" ? "المحطة التالية" : "Next stop"}
              disabled={index === FLEET_STOPS - 1}
              onClick={() => {
                handle.current?.scrollToStop(Math.min(FLEET_STOPS - 1, index + 1));
              }}
            >
              <span aria-hidden="true">{l === "ar" ? "‹" : "›"}</span>
            </button>
          </nav>
        ) : (
        <nav className="fleet-rail" aria-label={l === "ar" ? "محطات الجولة" : "Tour stops"}>
          <ol>
            {FLEET_TOUR.stops.map((s, i) => (
              <li key={s.id}>
                <button
                  type="button"
                  className={`fleet-rail-btn${i < index ? " is-done" : ""}${i === index ? " is-active" : ""}`}
                  aria-current={i === index ? "step" : undefined}
                  aria-label={`${l === "ar" ? "المحطة" : "Stop"} ${String(i + 1)}: ${s.rail[l]}`}
                  onClick={() => {
                    handle.current?.scrollToStop(i);
                  }}
                >
                  <span className="fleet-rail-bar" aria-hidden="true" />
                  <span className="fleet-rail-label" aria-hidden="true">
                    {s.rail[l]}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </nav>
        )}
      </div>
    </div>
  );
}

/* ── Static fallback ─────────────────────────────────────────────────── */

/** Side elevation of the same bus (bus-local x/y), drawn as SVG. RTL is
 *  the authored direction (front to the right, toward the inline-end…
 *  i.e. the bus faces the reading start); LTR mirrors the DRAWING only —
 *  marker numbers are placed at mirrored coordinates, never flipped. */
function BusElevation({ l }: { l: Locale }): JSX.Element {
  const mx = l === "en" ? -1 : 1;
  const X = (x: number): number => x * mx;
  const Y = (y: number): number => -y;
  const B = BUS;
  const markers = FLEET_TOUR.stops.map((s, i) => {
    const first = s.callouts[0];
    const def = first === undefined ? undefined : PARTS[first.part];
    return { n: i + 1, x: def?.anchor[0] ?? 0, y: def?.anchor[1] ?? 1 };
  });
  /* Most devices cluster at the dashboard, so numbers placed AT their
     parts collide. Instead: one evenly spaced row above the roof, ordered
     front → rear by anchor, each with a leader down to its part. */
  const order = markers
    .map((m, i) => ({ i, x: m.x }))
    .sort((a, b) => b.x - a.x)
    .map((o) => o.i);
  const placed = markers.map((m, i) => ({ ...m, x: 3.1 - order.indexOf(i) * 0.62, y: B.yr + 0.62 }));
  return (
    <svg
      className="fleet-svg"
      viewBox="-3.6 -2.75 7.2 3"
      role="img"
      aria-label={l === "ar" ? "رسم جانبي للحافلة بأرقام المحطات" : "Side view of the bus with numbered stops"}
    >
      <g className="fleet-svg-body" fill="none">
        <line x1={-3.6} y1={0} x2={3.6} y2={0} className="fleet-svg-ground" />
        <rect
          x={Math.min(X(B.x0), X(B.x1))}
          y={Y(B.yr)}
          width={B.x1 - B.x0}
          height={B.yr - B.yb}
          rx={0.12}
        />
        <line x1={X(-2.85)} y1={Y(B.winLo)} x2={X(B.door.x0)} y2={Y(B.winLo)} />
        <line x1={X(-2.85)} y1={Y(B.winHi)} x2={X(B.door.x0)} y2={Y(B.winHi)} />
        {Array.from({ length: 9 }, (_, k) => -2.85 + k * 0.58).map((x) => (
          <line key={x} x1={X(x)} y1={Y(B.winLo)} x2={X(x)} y2={Y(B.winHi)} />
        ))}
        <rect
          x={Math.min(X(B.door.x0), X(B.door.x1))}
          y={Y(B.door.y1)}
          width={B.door.x1 - B.door.x0}
          height={B.door.y1 - B.door.y0}
        />
        <rect
          x={Math.min(X(B.doorRear.x0), X(B.doorRear.x1))}
          y={Y(B.door.y1)}
          width={B.doorRear.x1 - B.doorRear.x0}
          height={B.door.y1 - B.door.y0}
        />
        {[B.axleF, B.axleR].map((ax) => (
          <g key={ax}>
            <circle cx={X(ax)} cy={Y(B.wheelR)} r={B.wheelR} />
            <circle cx={X(ax)} cy={Y(B.wheelR)} r={0.13} />
          </g>
        ))}
      </g>
      {placed.map((m, i) => {
        const src = markers[i];
        return (
          <g key={m.n} className="fleet-svg-marker">
            {src !== undefined && <line x1={X(src.x)} y1={Y(src.y)} x2={X(m.x)} y2={Y(m.y) + 0.13} />}
            <circle cx={X(m.x)} cy={Y(m.y)} r={0.15} />
            <text x={X(m.x)} y={Y(m.y)} dy="0.06" textAnchor="middle" dominantBaseline="middle">
              {m.n}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function FleetStatic({ l }: { l: Locale }): JSX.Element {
  return (
    <div className="fleet-static">
      <BusElevation l={l} />
      <ol className="fleet-static-list">
        {FLEET_TOUR.stops.map((stop, i) => (
          <li className="fleet-card fleet-card-static" key={stop.id}>
            <p className="fleet-card-top">
              <span className="fleet-count mono" dir="ltr">
                STOP {pad2(i + 1)} / {pad2(FLEET_STOPS)}
              </span>
              <span className="fleet-tag mono" dir="ltr">
                {stop.tag}
              </span>
            </p>
            <h3 className="fleet-title">{stop.title[l]}</h3>
            <p className="fleet-body">{stop.body[l]}</p>
            <SampleBlock stop={stop} l={l} />
          </li>
        ))}
      </ol>
      <Links l={l} />
    </div>
  );
}
