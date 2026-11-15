// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
import SpeakerGlyph from './icons/speaker.svg?react';
import HeadphonesGlyph from './icons/headphones.svg?react';
import PauseGlyph from './icons/pause.svg?react';
import PlayGlyph from './icons/play.svg?react';
import DownloadGlyph from './icons/download.svg?react';
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import * as React from 'react';

// ---------- icons ----------
export function SpeakerIcon() {
  return (
    <SpeakerGlyph />
  );
}

export function HeadphonesIcon() {
  return (
    <HeadphonesGlyph />
  );
}

export function EqualizerIcon() {
  return (
    <span className="dsh-tts-eq" aria-hidden={true}>
      <span className="dsh-tts-eq-bar" />
      <span className="dsh-tts-eq-bar" />
      <span className="dsh-tts-eq-bar" />
    </span>
  );
}

export function PauseIcon() {
  return (
    <PauseGlyph />
  );
}

export function PlayIcon() {
  return (
    <PlayGlyph />
  );
}

export function DownloadIcon() {
  return (
    <DownloadGlyph />
  );
}

export function SpinnerIcon() {
  return <span className="dsh-tts-spinner" aria-hidden={true} />;
}
