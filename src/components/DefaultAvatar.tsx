import { useEffect, useState } from 'react';
import { sanitizeHttpUrl } from '../utils/security';

interface AvatarImageProps {
  src?: string | null;
  name?: string;
  sizeClass?: string;
  className?: string;
}

export function DefaultAvatarSvg({ className = 'w-full h-full' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect width="64" height="64" rx="32" fill="#1b1c24" />
      <circle cx="32" cy="24" r="11" fill="#3f3f4e" />
      <path
        d="M14 54c1.8-9.8 9.2-15 18-15s16.2 5.2 18 15"
        fill="#3f3f4e"
      />
    </svg>
  );
}

export function AvatarImage({
  src,
  name = 'Usuario',
  sizeClass = 'w-10 h-10',
  className = '',
}: AvatarImageProps) {
  const safeSrc = sanitizeHttpUrl(src);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [safeSrc]);

  return (
    <div
      className={`${sizeClass} rounded-full overflow-hidden bg-zinc-800 border border-white/10 shrink-0 flex items-center justify-center ${className}`}
    >
      {safeSrc && !failed ? (
        <img
          src={safeSrc}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <DefaultAvatarSvg className="w-full h-full" />
      )}
    </div>
  );
}
