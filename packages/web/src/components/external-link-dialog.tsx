import { useState, type ReactElement } from "react";
import { Button } from "./button.js";
import { Modal } from "./modal.js";

export function ExternalLinkDialog({
  href,
  onClose,
}: {
  href: string;
  onClose: () => void;
}): ReactElement {
  const [copyLabel, setCopyLabel] = useState("Copy link");

  async function copyLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(href);
      setCopyLabel("Copied");
    } catch {
      setCopyLabel("Copy failed");
    }
  }

  return (
    <Modal title="Open external link?" onClose={onClose}>
      <p className="external-link-destination" dir="ltr">
        {href}
      </p>
      <div className="modal-actions">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="secondary" onClick={copyLink}>
          {copyLabel}
        </Button>
        <Button
          onClick={() => {
            window.open(href, "_blank", "noopener,noreferrer");
            onClose();
          }}
        >
          Open link
        </Button>
      </div>
    </Modal>
  );
}
