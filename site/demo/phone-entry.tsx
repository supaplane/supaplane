import { createRoot } from "react-dom/client";
import { PhoneGallery } from "./phone-gallery.js";

// Mount the phone in the surrounding launch page, sharing the embedded renderer’s
// offline store. A standalone workbench has no phone to mount.
const phone = window.frameElement?.ownerDocument.getElementById("iphone-app");
if (phone?.dataset.captures) {
  createRoot(phone).render(<PhoneGallery captures={phone.dataset.captures} />);
}
