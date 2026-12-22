"use client";

import { useCreateRequest } from "@/components/shortcuts/create-request";
import { createContext, useCallback, useContext, useMemo, useState } from "react";

import { RegisterIotDeviceDialog } from "./register-iot-device-dialog";

interface DevicesRegisterContextValue {
  openRegister: () => void;
}

const DevicesRegisterContext = createContext<DevicesRegisterContextValue>({
  openRegister: () => undefined,
});

export const useDevicesRegister = () => useContext(DevicesRegisterContext);

interface DevicesRegisterProviderProps {
  children: React.ReactNode;
  /** False on a page that answers the section's create requests itself. */
  answersCreateRequests?: boolean;
}

const ignoreCreateRequest = () => undefined;

/**
 * Provides the single "register device" dialog for the devices section, so the
 * header button and the overview's empty-state CTA open the same dialog.
 */
export function DevicesRegisterProvider({
  children,
  answersCreateRequests = true,
}: DevicesRegisterProviderProps) {
  const [open, setOpen] = useState(false);
  const openRegister = useCallback(() => setOpen(true), []);
  const value = useMemo(() => ({ openRegister }), [openRegister]);

  useCreateRequest("devices", answersCreateRequests ? openRegister : ignoreCreateRequest);

  return (
    <DevicesRegisterContext.Provider value={value}>
      {children}
      <RegisterIotDeviceDialog open={open} onOpenChange={setOpen} />
    </DevicesRegisterContext.Provider>
  );
}
