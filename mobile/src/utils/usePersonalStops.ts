import { useCallback, useEffect, useMemo, useState } from "react";
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { createStopShelf, type PersonalStop } from "./personalStops";

const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const storage = {
  read: (key: string) => SecureStore.getItemAsync(key, options),
  write: (key: string, value: string) => SecureStore.setItemAsync(key, value, options),
  remove: (key: string) => SecureStore.deleteItemAsync(key, options)
};

export function usePersonalStops(account: number, open: boolean) {
  const owner = Platform.OS === "web" ? 0 : account;
  const access = useMemo(() => createStopShelf(owner, storage), [owner]);
  const [shelf, setShelf] = useState<Awaited<ReturnType<typeof access>>>();
  useEffect(() => {
    let active = true;
    setShelf(undefined);
    if (owner && open) void access().then(snapshot => { if (active) setShelf(snapshot); });
    return () => { active = false; };
  }, [access, open, owner]);
  const change = useCallback((stop: PersonalStop, action: Parameters<typeof access>[1]) => {
    if (!owner) return;
    void access(stop, action).then(snapshot => setShelf(prev => prev?.owner === owner ? snapshot : prev));
  }, [access, owner]);
  return { rows: shelf?.owner === owner ? shelf.rows : [], change, failed: shelf?.owner === owner && shelf.temporary };
}
