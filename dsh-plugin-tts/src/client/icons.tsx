// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import * as React from 'react';


      // ---------- icons ----------
      export function SpeakerIcon() {
        return <svg viewBox="0 0 16 16" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.2} aria-hidden={true}><path d="M2.5 6v4h2.5L8 12.5v-9L5 6H2.5z" fill="currentColor" stroke="none" /><path d="M10 6.2a3 3 0 0 1 0 3.6" /><path d="M11.4 4.6a5 5 0 0 1 0 6.8" /></svg>;
      }

export function HeadphonesIcon() {
        return <svg viewBox="0 0 16 16" width={15} height={15} fill="none" stroke="currentColor" strokeWidth={1.4} aria-hidden={true}><path d="M3 9a5 5 0 0 1 10 0" /><path d="M2.5 8.5v3a.5.5 0 0 0 .5.5h2a.5.5 0 0 0 .5-.5v-3a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z" fill="currentColor" stroke="none" /><path d="M13.5 8.5v3a.5.5 0 0 1-.5.5h-2a.5.5 0 0 1-.5-.5v-3a.5.5 0 0 1 .5-.5h2a.5.5 0 0 1 .5.5z" fill="currentColor" stroke="none" /></svg>;
      }

export function EqualizerIcon() {
        return <span className="dsh-tts-eq" aria-hidden={true}><span className="dsh-tts-eq-bar" /><span className="dsh-tts-eq-bar" /><span className="dsh-tts-eq-bar" /></span>;
      }

export function PauseIcon() {
        return <svg viewBox="0 0 16 16" width={15} height={15} fill="currentColor" aria-hidden={true}><rect x={4.2} y={3} width={2.6} height={10} rx={1} /><rect x={9.2} y={3} width={2.6} height={10} rx={1} /></svg>;
      }

export function PlayIcon() {
        return <svg viewBox="0 0 16 16" width={15} height={15} fill="currentColor" aria-hidden={true}><path d="M5 3.4v9.2c0 .7.8 1.1 1.4.7l6.6-4.6c.5-.4.5-1.1 0-1.5L6.4 2.7c-.6-.4-1.4 0-1.4.7z" /></svg>;
      }

export function DownloadIcon() {
        return <svg viewBox="0 0 16 16" width={15} height={15} fill="none" stroke="currentColor" strokeWidth={1.4} aria-hidden={true}><path d="M8 2.5v7" /><path d="M5 6.5l3 3 3-3" /><path d="M3 11v1.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V11" /></svg>;
      }

export function SpinnerIcon() {
        return <span className="dsh-tts-spinner" aria-hidden={true} />;
      }
