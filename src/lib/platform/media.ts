import { Camera, MediaTypeSelection } from "@capacitor/camera";

/** Opens the native system photo picker; the app's own circular crop screen
 * handles positioning and export after the user selects an image. */
export async function chooseProfilePhoto(): Promise<string | undefined> {
  const { results } = await Camera.chooseFromGallery({
    mediaType: MediaTypeSelection.Photo,
    allowMultipleSelection: false,
    quality: 92,
    targetWidth: 2048,
    targetHeight: 2048,
    includeMetadata: false,
    webUseInput: true,
  });
  const selected = results.find((item) => item.type === 0 && Boolean(item.webPath));
  return selected?.webPath;
}
