"use client";

import { OPEN_DEVICE_REGISTER_EVENT } from "@/components/navigation/site-header/platform-header-events";
import { consumeCreateOnArrival } from "@/components/shortcuts/create-action";
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { useEffect } from "react";

import { RegisterIotDeviceDialog } from "./register-iot-device-dialog";

interface DevicesRegisterContextValue {
  openRegister: () => void;
}

const DevicesRegisterContext = createContext<DevicesRegisterContextValue>({
  openRegister: () => undefined,
});

export const useDevicesRegister = () => useContext(DevicesRegisterContext);

/**
 * Provides the single "register device" dialog for the devices section, so the
 * header button and the overview's empty-state CTA open the same dialog.
 */
export function DevicesRegisterProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const openRegister = useCallback(() => setOpen(true), []);
  const value = useMemo(() => ({ openRegister }), [openRegister]);

  useEffect(() => {
    window.addEventListener(OPEN_DEVICE_REGISTER_EVENT, openRegister);
    consumeCreateOnArrival("devices");
    return () => window.removeEventListener(OPEN_DEVICE_REGISTER_EVENT, openRegister);
  }, [openRegister]);

  return (
    <DevicesRegisterContext.Provider value={value}>
      {children}
      <RegisterIotDeviceDialog open={open} onOpenChange={setOpen} />
    </DevicesRegisterContext.Provider>
  );
}
