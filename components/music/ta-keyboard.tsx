"use client";

import React from "react";

import type { PerformanceInstrument } from "@/lib/music-studio-ai";

const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);

export type TaKeyRange = { low: number; high: number };

const MAX_SPAN = 48;

/** 吉他和弦指板的空弦音高（低到高）：E2 A2 D3 G3 B3 E4。 */
const GUITAR_STRINGS = [40, 45, 50, 55, 59, 64];
/** 小提琴四根弦（低到高）：G3 D4 A4 E5。 */
const VIOLIN_STRINGS = [55, 62, 69, 76];
const NOTE_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

/**
 * 根据音符分布取一段整八度的琴键范围（最多四个八度），
 * 让 TA 弹的键尽量都落在画面里。合成器和钢琴用。
 */
export function resolveTaKeyRange(events: Array<{ pitch: number }>): TaKeyRange {
    const pitches = events.map((event) => event.pitch).filter((pitch) => Number.isFinite(pitch));
    if (!pitches.length) return { low: 48, high: 71 };
    const low = Math.floor(Math.min(...pitches) / 12) * 12;
    // 上限取到 B（12k-1）而不是 C8，这样被压到四个八度时左端仍然落在 C 上。
    const high = Math.min(107, Math.ceil((Math.max(...pitches) + 1) / 12) * 12 - 1);
    // MAX_SPAN 是琴键个数（48 个 = 四个八度），所以左端是 high - 47。
    return high - low >= MAX_SPAN ? { low: high - (MAX_SPAN - 1), high } : { low, high };
}

/** 一个音落在哪根弦的哪一品：优先用最低的品（最开放的把位）。 */
function positionOnStrings(pitch: number, strings: number[], maxFret: number): { open: number; fret: number } | null {
    let best: { open: number; fret: number } | null = null;
    for (const open of strings) {
        const fret = pitch - open;
        if (fret < 0 || fret > maxFret) continue;
        if (!best || fret < best.fret) best = { open, fret };
    }
    return best;
}

function fretCount(range: TaKeyRange, strings: number[], cap: number): number {
    return Math.max(12, Math.min(cap, range.high - Math.min(...strings)));
}

/** 指板视图：横着是品格，竖着是琴弦；亮起的是 TA 正在按的位置。 */
function TaFretboard({ strings, range, lit, cap }: { strings: number[]; range: TaKeyRange; lit: Set<number>; cap: number }) {
    const maxFret = fretCount(range, strings, cap);
    // 每个正在响的音找到唯一的位置，避免同一个音在两根弦上亮两次。
    const litCells = new Set<string>();
    for (const pitch of lit) {
        const spot = positionOnStrings(pitch, strings, maxFret);
        if (spot) litCells.add(`${spot.open}:${spot.fret}`);
    }
    const ordered = [...strings].reverse();
    return (
        <div className="ms-ta-tab" aria-hidden="true" style={{ gridTemplateColumns: `20px repeat(${maxFret + 1}, minmax(13px, 1fr))` }}>
            <span />
            {Array.from({ length: maxFret + 1 }, (_, fret) => (
                <span key={`num-${fret}`} className="ms-ta-fret-num">{fret === 0 ? "" : fret}</span>
            ))}
            {ordered.map((open) => (
                <React.Fragment key={open}>
                    <span className="ms-ta-string-label">{NOTE_NAMES[open % 12]}</span>
                    {Array.from({ length: maxFret + 1 }, (_, fret) => (
                        <div key={fret} className="ms-ta-fret" data-down={litCells.has(`${open}:${fret}`)} />
                    ))}
                </React.Fragment>
            ))}
        </div>
    );
}

/** TA 演奏时的琴键 / 指板。只看不弹，用户自己的输入区在下面照常可按。 */
export default function TaInstrumentView({ instrument, range, lit }: { instrument: PerformanceInstrument; range: TaKeyRange; lit: Set<number> }) {
    if (instrument === "guitar") return <TaFretboard strings={GUITAR_STRINGS} range={range} lit={lit} cap={15} />;
    if (instrument === "violin") return <TaFretboard strings={VIOLIN_STRINGS} range={range} lit={lit} cap={17} />;

    const pitches: number[] = [];
    for (let pitch = range.low; pitch <= range.high; pitch += 1) pitches.push(pitch);
    const whiteKeys = pitches.filter((pitch) => !BLACK_KEYS.has(pitch % 12));
    const blackKeys = pitches.filter((pitch) => BLACK_KEYS.has(pitch % 12));
    return (
        <div className="ms-ta-keys" aria-hidden="true">
            {whiteKeys.map((pitch) => (
                <div
                    key={pitch}
                    className="ms-ta-key white"
                    data-down={lit.has(pitch)}
                >
                    {pitch % 12 === 0 ? <span>{`C${Math.floor(pitch / 12) - 1}`}</span> : null}
                </div>
            ))}
            {blackKeys.map((pitch) => (
                <div
                    key={pitch}
                    className="ms-ta-key black"
                    data-down={lit.has(pitch)}
                    style={{
                        left: `${(pitches.filter((value) => value < pitch && !BLACK_KEYS.has(value % 12)).length / whiteKeys.length) * 100}%`,
                        width: `calc(100% / ${whiteKeys.length} * 0.62)`,
                    }}
                />
            ))}
        </div>
    );
}
