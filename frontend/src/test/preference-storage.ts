const values = new Map<string, string>();
export const testPreferenceStorage = {
  getItem(key: string) {
    return values.get(key) ?? null;
  },
  setItem(key: string, value: string) {
    values.set(key, String(value));
  },
  removeItem(key: string) {
    values.delete(key);
  },
  async whenSaved(): Promise<void> {},
};
export function resetTestPreferences() {
  values.clear();
}
