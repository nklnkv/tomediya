import {Select} from '@gravity-ui/uikit';

type ChoiceProps = {
  label: string;
  disabled?: boolean;
  value: string;
  options: {value: string; content: string}[];
  onChange: (value: string) => void;
};

export function Choice({label, disabled, value, options, onChange}: ChoiceProps) {
  return <Select label={label} disabled={disabled} width="max" value={[value]} options={options}
    onUpdate={([next]) => { if (next !== undefined) onChange(next); }}/>;
}
