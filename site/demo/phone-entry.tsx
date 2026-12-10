import { createRoot } from "react-dom/client";
import { Phone } from "./phone.js";

// Mount the phone in the surrounding launch page, sharing the embedded renderer’s
// offline store. A standalone workbench has no phone to mount.
const phone = window.frameElement?.ownerDocument.getElementById("iphone-app");
if (phone) createRoot(phone).render(<Phone />);
