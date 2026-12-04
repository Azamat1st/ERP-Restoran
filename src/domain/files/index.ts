// files: сохранить фото, прочитать с проверкой прав, метка времени фото («Границы» → files).
export { deleteOrphanPhotos, MAX_PHOTO_BYTES, PHOTO_PURPOSES, photoTimeFlag, readPhoto, storePhoto, storePhotoInTx,
  type PhotoPurpose, type StorePhotoInput, type StoredPhoto, type TakenAtSource } from './photos';
