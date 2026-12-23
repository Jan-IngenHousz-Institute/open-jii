import { HeaderBar } from "./header-bar";
import { loadPublicNavigation } from "./load-public-navigation";

interface PublicHeaderProps {
  locale: string;
}

/** The header of the public pages. Its words come from the `publicNavigation` namespace. */
export async function PublicHeader({ locale }: PublicHeaderProps) {
  return <HeaderBar locale={locale} links={await loadPublicNavigation(locale)} />;
}
