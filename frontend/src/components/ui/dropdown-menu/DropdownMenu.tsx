import { useEffect, useRef, useState } from 'react';
import { MoreVertical } from 'lucide-react';
import { Button, IconButton } from '../button';
import './DropdownMenu.css';

export interface DropdownItem {
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  variant?: 'default' | 'danger';
}

interface DropdownMenuProps {
  items: DropdownItem[];
  align?: 'left' | 'right';
  /**
   * Custom trigger instead of the "more" (⋮) icon: a labelled outline button,
   * or an icon button with `label` as its accessible name when `iconOnly`.
   */
  trigger?: { label: string; icon?: React.ReactNode; iconOnly?: boolean };
}

export default function DropdownMenu({ items, align = 'right', trigger }: DropdownMenuProps) {
  const [open, setOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const triggerWrapRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    if (open) document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  const handleToggle = (event: React.MouseEvent) => {
    event.stopPropagation();
    setOpen((prev) => {
      const anchor = triggerRef.current ?? triggerWrapRef.current;
      if (!prev && anchor) {
        const rect = anchor.getBoundingClientRect();
        const style: React.CSSProperties = {
          top: rect.bottom + 4,
        };
        if (align === 'right') {
          style.right = window.innerWidth - rect.right;
        } else {
          style.left = rect.left;
        }
        setMenuStyle(style);
      }
      return !prev;
    });
  };

  return (
    <div ref={ref} className="dropdown">
      {trigger && !trigger.iconOnly ? (
        <span ref={triggerWrapRef} className="dropdown__trigger">
          <Button
            variant="outline"
            size="sm"
            icon={trigger.icon}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={handleToggle}
          >
            {trigger.label}
          </Button>
        </span>
      ) : (
        <IconButton
          ref={triggerRef}
          label={trigger?.label ?? 'Más opciones'}
          icon={trigger?.icon ?? <MoreVertical size={18} />}
          tone="primary"
          size={trigger ? 'sm' : 'xs'}
          onClick={handleToggle}
        />
      )}

      {open && (
        <div
          className="dropdown__menu"
          style={menuStyle}
          role="menu"
        >
          {items.map((item, idx) => (
            <button
              key={idx}
              onClick={(event) => {
                event.stopPropagation();
                item.onClick();
                setOpen(false);
              }}
              className={`dropdown__item ${item.variant === 'danger' ? 'dropdown__item--danger' : ''}`}
              role="menuitem"
            >
              {item.icon && <span className="dropdown__item-icon">{item.icon}</span>}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
