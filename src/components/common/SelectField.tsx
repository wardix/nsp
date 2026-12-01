import { VStack } from '@astryxdesign/core/Layout';
import { Selector, type SelectorProps } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { FormLabel } from './FormLabel';
import { FormFieldError } from './FormFieldError';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export type SelectFieldProps = DistributiveOmit<SelectorProps, 'label'> & {
  label: string;
  error?: string;
  required?: boolean;
  description?: string;
  hideLabel?: boolean;
};

/**
 * Reusable select/dropdown field with label, description, and error display.
 * Wraps `@astryxdesign/core/Selector` to stay visually consistent with `FormField`.
 */
export function SelectField({
  label,
  error,
  required,
  description,
  hideLabel = false,
  status,
  ...selectorProps
}: SelectFieldProps) {
  const effectiveStatus = error ? { type: 'error' as const } : status;
  const props = {
    ...selectorProps,
    label,
    isLabelHidden: true,
    status: effectiveStatus,
  } as SelectorProps;

  return (
    <VStack gap={1}>
      {!hideLabel && <FormLabel required={required}>{label}</FormLabel>}
      <Selector {...props} />
      {description && !error && (
        <Text type="supporting" color="secondary">
          {description}
        </Text>
      )}
      {error && <FormFieldError>{error}</FormFieldError>}
    </VStack>
  );
}
