interface VjLogoProps {
  className?: string;
  size?: number;
  variant?: 'dark' | 'light';
}

export function VjLogo({ className = '', size = 40, variant = 'dark' }: VjLogoProps) {
  const bg = variant === 'dark' ? '#0F172A' : '#FFFFFF';
  const primaryStroke = variant === 'dark' ? '#FFFFFF' : '#0F172A';
  const accentStroke = '#2563EB';
  const accentFill = '#2563EB';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 96 96"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="vidjob logo"
      role="img"
    >
      <rect x="4" y="4" width="88" height="88" rx="22" fill={bg} />
      <rect
        x="4"
        y="4"
        width="88"
        height="88"
        rx="22"
        stroke={variant === 'dark' ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.08)'}
        strokeWidth="2"
      />
      {/* Stylized "v" */}
      <path
        d="M23 34L36.5 62L50 34"
        stroke={primaryStroke}
        strokeWidth="9.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Stylized "j" with blue play/accent dot */}
      <circle cx="67.5" cy="27.5" r="5.5" fill={accentFill} />
      <path
        d="M67.5 40V58.5C67.5 66.232 61.732 72 54 72C50.4 72 47.4 70.7 45.2 68.5"
        stroke={accentStroke}
        strokeWidth="9.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
