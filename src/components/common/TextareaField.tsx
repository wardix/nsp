import { VStack } from '@astryxdesign/core/Layout';
import { TextArea, type TextAreaProps } from '@astryxdesign/core/TextArea';
import { Text } from '@astryxdesign/core/Text';
import { FormLabel } from './FormLabel';
import { FormFieldError } from './FormFieldError';

export interface TextareaFieldProps extends Omit<TextAreaProps, 'label'> {
  label: string;
  error?: string;
  required?: boolean;
  description?: string;
  hideLabel?: boolean;
}

/**
 * Reusable multi-line textarea field with label, description, and error display.
 * Wraps `@astryxdesign/core/TextArea` to stay visually consistent with `FormField`.
 */
export function TextareaField({
  label,
  error,
  required,
  description,
  hideLabel = false,
  ...textAreaProps
}: TextareaFieldProps) {
  return (
    <VStack gap={1}>
      {!hideLabel && <FormLabel required={required}>{label}</FormLabel>}
      <TextArea
        label={label}
        isLabelHidden
        status={error ? { type: 'error' } : textAreaProps.status}
        {...textAreaProps}
      />
      {description && !error && (
        <Text type="supporting" color="secondary">
          {description}
        </Text>
      )}
      {error && <FormFieldError>{error}</FormFieldError>}
    </VStack>
  );
}
