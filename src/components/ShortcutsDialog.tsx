import { t } from "../i18n";
import { shortcutGroups } from "../shortcuts";
import type { ResolvedLanguage } from "../types";

interface ShortcutsDialogProps {
  language: ResolvedLanguage;
  onClose: () => void;
}

export function ShortcutsDialog({ language, onClose }: ShortcutsDialogProps) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="shortcuts-dialog" onClick={(event) => event.stopPropagation()}>
        <div className="shortcuts-head">
          <strong>{t(language, "shortcuts")}</strong>
          <button type="button" onClick={onClose}>
            {t(language, "close")}
          </button>
        </div>
        {shortcutGroups(language).map((group) => (
          <section key={group.id}>
            <h2>{group.title}</h2>
            {group.items.map((item) => (
              <div key={item.id} className="shortcut-row">
                <span>{item.name}</span>
                <kbd>{item.keys}</kbd>
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
