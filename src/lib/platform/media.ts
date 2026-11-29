import { Camera, MediaTypeSelection } from "@capacitor/camera";

/**
 * Capacitor Camera 8.1+ replaced the old Camera.getPhoto(Prompt) workflow.
 * chooseFromGallery uses Android's system Photo Picker and a file input on web.
 * Android does not require broad photo-library permissions for this picker.
 */
export async function chooseProfilePhoto(): Promise<string | undefined> {
  const { results } = await Camera.chooseFromGallery({
    mediaType: MediaTypeSelection.Photo,
    allowMultipleSelection: false,
    quality: 88,
    targetWidth: 1024,
    targetHeight: 1024,
    includeMetadata: true,
    webUseInput: true,
  });

  const selected = results.find((item) => item.type === 0 && Boolean(item.webPath));
  if (!selected?.webPath) return undefined;
  return selected.webPath;
}
