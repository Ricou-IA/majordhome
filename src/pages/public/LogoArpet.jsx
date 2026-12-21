import '@fontsource-variable/lora';

// Logo d'Arpet : le mot en Lora, le fil à plomb accroché au centre du point. Tout est en
// `em`, la taille se règle par la classe de texte. Même dessin que sur le site www.arpet.ai.
export default function LogoArpet({ className = '' }) {
  return (
    <p
      translate="no"
      className={`relative inline-block font-lora font-bold leading-none tracking-[-0.02em] text-secondary-900 ${className}`}
    >
      Arpet.
      <svg
        className="pointer-events-none absolute right-[-0.154em] top-[0.78em] h-[2.35em] w-[0.5em]"
        viewBox="0 -270 100 470"
        aria-hidden="true"
        focusable="false"
      >
        <circle cx="50" cy="25" r="8.5" fill="none" stroke="#c2a060" strokeWidth="5" />
        <path d="M43.5 19.5a8.5 8.5 0 0 0-2 5.5" fill="none" stroke="#e3c684" strokeWidth="2.2" />
        <line x1="50" y1="-270" x2="50" y2="26" stroke="#1c1915" strokeWidth="5" strokeLinecap="round" />
        <rect x="30" y="32" width="40" height="8" fill="#c7a15e" />
        <rect x="37" y="32" width="7" height="8" fill="#e3c684" />
        <rect x="62" y="32" width="8" height="8" fill="#a98646" />
        <rect x="35" y="40" width="30" height="10" fill="#bd9853" />
        <rect x="40" y="40" width="5" height="10" fill="#dcbf7c" />
        <rect x="58" y="40" width="7" height="10" fill="#a07e41" />
        <path d="M35 50H65L88 68H12Z" fill="#c7a15e" />
        <path d="M36 50H43L37 68H22Z" fill="#e3c684" />
        <path d="M58 50H65L88 68H66Z" fill="#a98646" />
        <path d="M12 68H88V70.5H12Z" fill="#e8cf93" />
        <path d="M12 70.5H88L60 162H40Z" fill="#c7a15e" />
        <path d="M24 70.5H38L46 162H42.5Z" fill="#e3c684" />
        <path d="M68 70.5H88L60 162H56Z" fill="#a98646" />
        <path d="M40 162H60L50 197Z" fill="#454952" />
        <path d="M50 162H60L50 197Z" fill="#2e3138" />
      </svg>
    </p>
  );
}
