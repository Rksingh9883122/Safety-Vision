import React from 'react';

export const INTELSENSE_LOGO_PATH = '/assets/aistudio/image_56ab76ad.png';

interface IntelsenseLogoProps {
  className?: string;
  heightClass?: string;
}

export const IntelsenseLogo: React.FC<IntelsenseLogoProps> = ({
  className = '',
  heightClass = 'h-10',
}) => {
  return (
    <div
      className={`inline-flex items-center rounded-xl bg-[#0B4DD8] p-0.5 shrink-0 ${className}`}
    >
      <img
        src={INTELSENSE_LOGO_PATH}
        alt="Intelsense Solutions"
        referrerPolicy="no-referrer"
        className={`${heightClass} w-auto object-contain rounded-lg select-none`}
      />
    </div>
  );
};

interface IntelsenseHologramProps {
  size?: 'sm' | 'md' | 'lg';
  label?: string;
  darkSurface?: boolean;
  className?: string;
}

export const IntelsenseHologram: React.FC<IntelsenseHologramProps> = ({
  size = 'md',
  label,
  darkSurface = false,
  className = '',
}) => {
  const rawId = React.useId();
  const gradId = `intelsenseHoloGrad-${rawId.replace(/:/g, '')}`;

  const dims =
    size === 'sm'
      ? 'w-9 h-9'
      : size === 'lg'
        ? 'w-16 h-16'
        : 'w-11 h-11';

  const svgDims =
    size === 'sm'
      ? 'w-6 h-6'
      : size === 'lg'
        ? 'w-11 h-11'
        : 'w-7 h-7';

  return (
    <div className={`inline-flex items-center gap-2.5 shrink-0 ${className}`}>
      <div
        className={`intelsense-hologram-shell ${dims} rounded-full flex items-center justify-center border ${
          darkSurface ? 'border-sky-300/40 bg-[#0B4DD8]/30' : 'border-[#0B4DD8]/30'
        }`}
        title="Intelsense Safety Vision Verified Hologram"
      >
        <svg
          viewBox="0 0 64 64"
          className={`${svgDims} relative z-10`}
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={darkSurface ? '#93C5FD' : '#0B4DD8'} />
              <stop offset="50%" stopColor={darkSurface ? '#38BDF8' : '#0284C7'} />
              <stop offset="100%" stopColor={darkSurface ? '#4ADE80' : '#0E7A20'} />
            </linearGradient>
          </defs>

          {/* Outer Rotating Holographic Security Ring */}
          <circle
            cx="32"
            cy="32"
            r="28"
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth="1.5"
            strokeDasharray="4 3"
            className="intelsense-hologram-ring"
            opacity="0.75"
          />

          {/* Iconic Intelsense 3-Node Sensor Hexagon */}
          <polygon
            points="32,19 43,25.5 43,38.5 32,45 21,38.5 21,25.5"
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth="3"
            strokeLinejoin="round"
          />
          <circle cx="32" cy="32" r="4.2" fill={`url(#${gradId})`} />

          {/* Top node */}
          <line
            x1="32"
            y1="19"
            x2="32"
            y2="12"
            stroke={`url(#${gradId})`}
            strokeWidth="2.6"
            strokeLinecap="round"
          />
          <circle
            cx="32"
            cy="9"
            r="3.2"
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth="2.4"
          />

          {/* Bottom-left node */}
          <line
            x1="21"
            y1="38.5"
            x2="14.5"
            y2="42.5"
            stroke={`url(#${gradId})`}
            strokeWidth="2.6"
            strokeLinecap="round"
          />
          <circle
            cx="11.5"
            cy="44.2"
            r="3.2"
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth="2.4"
          />

          {/* Bottom-right node */}
          <line
            x1="43"
            y1="38.5"
            x2="49.5"
            y2="42.5"
            stroke={`url(#${gradId})`}
            strokeWidth="2.6"
            strokeLinecap="round"
          />
          <circle
            cx="52.5"
            cy="44.2"
            r="3.2"
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth="2.4"
          />
        </svg>
      </div>

      {label && (
        <div
          className={`text-sm font-display font-semibold tracking-tight leading-tight ${
            darkSurface ? 'text-white' : 'text-[#072B7A]'
          }`}
        >
          {label}
        </div>
      )}
    </div>
  );
};
