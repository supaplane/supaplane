import { useEffect } from "react";
import { useNavigationContainerRef, usePathname, useRouter } from "expo-router";

import { navigationTarget } from "./startup-route.js";
import { useConnectionStore } from "./state/connection-store.js";

export function useStartupRedirect(): void {
  const router = useRouter();
  const navigation = useNavigationContainerRef();
  const pathname = usePathname();
  const status = useConnectionStore((s) => s.status);

  useEffect(() => {
    const sync = (): void => {
      const href = navigationTarget(pathname, status, navigation.isReady());
      if (!href) return;
      router.replace(href);
    };

    if (!navigation.isReady()) return navigation.addListener("ready", sync);
    sync();
  }, [navigation, pathname, router, status]);
}
