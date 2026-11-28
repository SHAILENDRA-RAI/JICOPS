import { Camera, CameraResultType, CameraSource } from "@capacitor/camera";

export async function chooseProfilePhoto() {
  const permission = await Camera.requestPermissions({ permissions: ["camera", "photos"] });
  if (permission.camera === "denied" && permission.photos === "denied") {
    throw new Error("Camera and photo library access were not granted.");
  }
  const photo = await Camera.getPhoto({
    source: CameraSource.Prompt,
    resultType: CameraResultType.Uri,
    quality: 85,
    allowEditing: true,
    width: 1024,
    height: 1024
  });
  return photo.webPath;
}
