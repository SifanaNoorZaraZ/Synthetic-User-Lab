import React, { useState } from 'react';
import { LabRobot } from './LabRobot.tsx';

interface WelcomeScreenProps {
  onEnter: () => void;
}

export const WelcomeScreen: React.FC<WelcomeScreenProps> = ({ onEnter }) => {
  const [hovered, setHovered] = useState(false);

  return (
    <main
      aria-label="Welcome to Synthetic User Lab"
      className="relative min-h-[100dvh] w-full flex flex-col items-center justify-center overflow-hidden px-6 py-10 select-none"
      style={{
        background:
          'radial-gradient(ellipse 72% 62% at 50% 46%, #fffdf9 0%, #f5ede2 52%, #e9dccb 100%)',
      }}
    >
      {/* Subtle champagne & burgundy ambient aura behind the robot */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-[58%] w-[320px] h-[320px] sm:w-[440px] sm:h-[440px] rounded-full transition-opacity duration-500"
        style={{
          background:
            'radial-gradient(circle, rgba(194,152,88,0.22) 0%, rgba(110,48,41,0.06) 46%, rgba(250,246,240,0) 74%)',
          opacity: hovered ? 1 : 0.7,
        }}
      />

      {/* Minimal centered interactive focal group: waving 3D robot + luminous title */}
      <div className="relative z-10 flex flex-col items-center justify-center w-full max-w-[460px]">
        <button
          type="button"
          onClick={onEnter}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          onFocus={() => setHovered(true)}
          onBlur={() => setHovered(false)}
          aria-label="Enter Synthetic User Lab dashboard"
          className="group relative w-full flex items-center justify-center cursor-pointer bg-transparent border-0 p-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#b08749]/70 focus-visible:ring-offset-4 focus-visible:ring-offset-[#f5ede2] rounded-3xl transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] hover:-translate-y-1 active:scale-[0.985]"
        >
          <LabRobot
            size="hero"
            mood="idle"
            wave
            isHovered={hovered}
            className="w-full pointer-events-none"
          />
        </button>

        <button
          type="button"
          onClick={onEnter}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          onFocus={() => setHovered(true)}
          onBlur={() => setHovered(false)}
          aria-label="Open Synthetic User Lab"
          className="mt-2 sm:mt-4 cursor-pointer bg-transparent border-0 px-4 py-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#b08749]/70 focus-visible:ring-offset-4 focus-visible:ring-offset-[#f5ede2] rounded-xl transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] hover:scale-[1.015] active:scale-[0.99]"
        >
          <h1
            className="welcome-title-glow font-display font-semibold tracking-tight text-center text-[#261a13] leading-none"
            style={{ fontSize: 'clamp(2.5rem, 6vw, 4.25rem)' }}
          >
            Synthetic User Lab
          </h1>
          <span
            aria-hidden="true"
            className="block mx-auto mt-3.5 h-[1px] transition-all duration-300"
            style={{
              width: hovered ? '78%' : '48%',
              background:
                'linear-gradient(90deg, rgba(176,135,73,0) 0%, rgba(176,135,73,0.72) 38%, rgba(110,48,41,0.68) 50%, rgba(176,135,73,0.72) 62%, rgba(176,135,73,0) 100%)',
            }}
          />
        </button>
      </div>
    </main>
  );
};
