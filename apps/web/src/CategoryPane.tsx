import { useState, type ReactNode, type ComponentProps } from "react";
import { Icon } from "./icons";
import "./category-pane.less";

type Category = {
  name: string;
  icon: ComponentProps<typeof Icon>["name"];
  content: ReactNode;
};

export function CategoryPane({
  label,
  sections,
  active,
  onSelect,
}: {
  label: string;
  sections: Category[];
  active?: string | undefined;
  onSelect?: (key: string) => void;
}) {
  const [selected, select] = useState("");
  const current =
    sections.find((s) => s.name === (active ?? selected)) ?? sections[0];
  if (!current) return null;
  return (
    <div className="category-pane">
      <nav aria-label={label}>
        {sections.map(({ name, icon }) => (
          <button
            key={name}
            type="button"
            aria-current={current.name === name ? "page" : undefined}
            onClick={() => {
              select(name);
              onSelect?.(name);
            }}
          >
            <Icon name={icon} />
            {name}
          </button>
        ))}
      </nav>
      <section key={current.name} aria-label={current.name}>
        <h3>{current.name}</h3>
        {current.content}
      </section>
    </div>
  );
}
