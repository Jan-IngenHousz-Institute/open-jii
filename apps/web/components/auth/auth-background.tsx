import Image from "next/image";

import type { AuthPhoto } from "./auth-photo";

// The scrim darkens the photo identically in both themes, so it is a fixed
// literal rather than a theme token.
// eslint-disable-next-line no-restricted-syntax -- fixed neutral photo scrim
const scrim = "from-black via-black/80 to-black/40 absolute inset-0 bg-gradient-to-l";

/** The photo backdrop shared by the auth pages, under a neutral scrim. */
export function AuthBackground({ photo, alt }: { photo: AuthPhoto; alt: string }) {
  return (
    <div className="fixed inset-0 z-0 w-full">
      <Image src={photo} alt={alt} fill sizes="100vw" priority className="object-cover" />
      <div className={scrim} />
    </div>
  );
}
