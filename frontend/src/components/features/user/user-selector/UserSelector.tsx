import { useTranslation } from 'react-i18next';
import { useUsers } from '@/hooks/useProfile';
import type { UserProfile } from '@/types';
import { Autocomplete } from '@/components/ui/autocomplete';
import type { AutocompleteOption } from '@/components/ui/autocomplete';
import './UserSelector.css';

interface UserSelectorProps {
  value: string;
  onChange: (userId: string, user: UserProfile) => void;
  /** Shows a clear (×) button when provided. Pass it only where "no user" is a valid state. */
  onClear?: () => void;
  label?: string;
  placeholder?: string;
  /**
   * Label style, as FormField's `variant`: "eyebrow" (small uppercase, the
   * default — used in Settings) or "default" (like the other form labels).
   */
  labelVariant?: 'eyebrow' | 'default';
}

function UserOption({ option }: { option: AutocompleteOption }) {
  return (
    <>
      <span className="settings-user-selector__option-name">{option.label}</span>
      {option.sublabel && (
        <span className="settings-user-selector__option-email">{option.sublabel}</span>
      )}
    </>
  );
}

export default function UserSelector({
  value,
  onChange,
  onClear,
  label,
  placeholder,
  labelVariant = 'eyebrow',
}: UserSelectorProps) {
  const { t } = useTranslation();
  const { data: users = [] } = useUsers(true);

  const options: AutocompleteOption[] = users
    .filter((user) => user.isActive !== false)
    .map((user) => ({
      id: user.id,
      label: [user.firstName, user.lastName].filter(Boolean).join(' '),
      sublabel: user.email ?? undefined,
    }));

  const handleChange = (id: string) => {
    if (!id) {
      onClear?.();
      return;
    }
    const matchedUser = users.find((user) => user.id === id);
    if (matchedUser) onChange(id, matchedUser);
  };

  const selector = (
    <Autocomplete
      classNamePrefix="settings-user-selector"
      options={options}
      value={value}
      onChange={handleChange}
      showClear={Boolean(onClear)}
      placeholder={placeholder ?? t('common.searchUser')}
      label={label ?? t('common.user')}
      renderOption={(option) => <UserOption option={option} />}
    />
  );
  return labelVariant === 'default' ? <div className="user-selector--default-label">{selector}</div> : selector;
}
