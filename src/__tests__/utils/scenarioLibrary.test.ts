import { describe, expect, it } from 'vitest';
import { HOTSPOT_MAP } from '../../data';
import { createInitialScenarioState } from '../../state/store';
import {
  buildStarterStudies,
  createLibraryRecordFromState,
  deleteLibraryRecord,
  duplicateLibraryRecord,
  exportLibraryJson,
  importLibraryJson,
  loadUserLibrary,
  renameLibraryRecord,
  saveUserLibrary,
  SCENARIO_LIBRARY_STORAGE_KEY,
} from '../../utils/scenarioLibrary';
import { decodeCompactScenario } from '../../utils/urlState';

function createMemoryStorage(throwQuota = false): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      if (throwQuota) {
        const err = new DOMException('Quota exceeded', 'QuotaExceededError');
        throw err;
      }
      map.set(key, value);
    },
  };
}

describe('Zero-Backend Local Scenario Library', () => {
  it('provides 3 valid built-in Starter Studies covering Ladakh, Chabua 2-Axis Pincer + C2, and Arabian Sea Ducting', () => {
    const studies = buildStarterStudies();
    expect(studies).toHaveLength(3);

    for (const study of studies) {
      expect(study.builtIn).toBe(true);
      const decoded = decodeCompactScenario(study.compact);
      expect(decoded.kind).toBe('ok');
    }

    const chabua = studies.find((s) => s.id === 'starter-chabua-pincer')!;
    const chabuaDec = decodeCompactScenario(chabua.compact);
    expect(chabuaDec.kind).toBe('ok');
    if (chabuaDec.kind === 'ok') {
      expect(chabuaDec.scenario.secondaryAxes).toHaveLength(1);
      expect(chabuaDec.scenario.radars.some((r) => r.presetId === 'iaccs_c2')).toBe(true);
      expect(chabuaDec.scenario.standoffJammer?.enabled).toBe(true);
    }

    const arabian = studies.find((s) => s.id === 'starter-arabian-sea-emcon')!;
    const arabianDec = decodeCompactScenario(arabian.compact);
    expect(arabianDec.kind).toBe('ok');
    if (arabianDec.kind === 'ok') {
      expect(arabianDec.scenario.atmosphere).toBe('maritime_ducting');
      expect(arabianDec.scenario.radars.some((r) => r.emconMode === 'ambush')).toBe(true);
    }
  });

  it('supports Save, Load, Rename, Duplicate, Delete, Export/Import JSON, corrupted recovery, and QuotaExceededError', () => {
    const storage = createMemoryStorage();
    const state = createInitialScenarioState(HOTSPOT_MAP.ladakh);
    const cam = { center: { lat: 34.13, lng: 77.55 }, zoom: 7.2, pitch: 0, bearing: 0, is3D: false };

    const rec = createLibraryRecordFromState(state, cam, 'Custom Ladakh Test', 'Notes here');
    const saveRes = saveUserLibrary([rec], storage);
    expect(saveRes.ok).toBe(true);

    let loaded = loadUserLibrary(storage);
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.title).toBe('Custom Ladakh Test');

    loaded = renameLibraryRecord(loaded, rec.id, 'Renamed Study');
    expect(loaded[0]?.title).toBe('Renamed Study');

    loaded = duplicateLibraryRecord(loaded, rec.id);
    expect(loaded).toHaveLength(2);
    expect(loaded[0]?.title).toBe('Renamed Study (Copy)');

    const exported = exportLibraryJson(loaded);
    const imported = importLibraryJson([], exported);
    expect(imported.ok).toBe(true);
    expect(imported.importedCount).toBe(2);

    const afterDelete = deleteLibraryRecord(loaded, rec.id);
    expect(afterDelete).toHaveLength(1);

    // Corrupted JSON recovers gracefully to []
    storage.setItem(SCENARIO_LIBRARY_STORAGE_KEY, '{bad json');
    expect(loadUserLibrary(storage)).toEqual([]);

    // QuotaExceededError returns clean error instead of throwing
    const fullStorage = createMemoryStorage(true);
    const quotaRes = saveUserLibrary([rec], fullStorage);
    expect(quotaRes.ok).toBe(false);
    expect(quotaRes.error).toContain('quota');
  });
});
