export type CharacterAsset = {
  id: string;
  characterName: string;
  name: string;
  dataUrl: string;
  mimeType: string;
};

const DB_NAME = 'flow-director-assets';
const STORE_NAME = 'character-assets';

function openAssetDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'userId' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Gagal membuka penyimpanan aset karakter.'));
  });
}

export async function loadCharacterAssets(userId: string): Promise<CharacterAsset[]> {
  const db = await openAssetDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(userId);
    request.onsuccess = () => resolve(Array.isArray(request.result?.assets) ? request.result.assets : []);
    request.onerror = () => reject(request.error || new Error('Gagal memuat aset karakter.'));
  });
}

export async function saveCharacterAssets(userId: string, assets: CharacterAsset[]) {
  const db = await openAssetDb();
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).put({ userId, assets });
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('Gagal menyimpan aset karakter.'));
  });
}
