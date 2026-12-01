import { useState, type ReactNode, type FormEvent } from "react";
import {
  Badge,
  Box,
  Button,
  Field,
  Flex,
  Heading,
  Input,
  NativeSelect,
  Stack,
  Text,
  Textarea,
  Skeleton,
  createToaster,
  Toaster,
  Toast,
  Portal,
} from "@chakra-ui/react";
import type { ConfigurationSchema, JsonObject } from "@evolving/sdk";
export const toaster = createToaster({
  placement: "bottom-end",
  duration: 5000,
});
export function Notifications() {
  return (
    <Portal>
      <Toaster toaster={toaster}>
        {(toast) => (
          <Toast.Root>
            <Toast.Indicator />
            <Toast.Title>{toast.title}</Toast.Title>
            <Toast.Description>{toast.description}</Toast.Description>
            <Toast.CloseTrigger />
          </Toast.Root>
        )}
      </Toaster>
    </Portal>
  );
}
export function notify(title: string) {
  toaster.create({ title, type: "success" });
}
export function report(error: unknown) {
  toaster.create({
    title: "Action failed",
    description: error instanceof Error ? error.message : String(error),
    type: "error",
    duration: 9000,
  });
}
export const date = (value: string) =>
  new Date(value).toLocaleString("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Budapest",
  });
export function PageTitle({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <Flex
      justify="space-between"
      align={{ base: "start", md: "end" }}
      gap="6"
      mb="9"
      flexWrap="wrap"
    >
      <Box>
        {eyebrow && (
          <Text className="eyebrow" mb="3">
            {eyebrow}
          </Text>
        )}
        <Heading
          fontWeight="500"
          fontSize={{ base: "30px", md: "36px" }}
          letterSpacing="-1.2px"
        >
          {title}
        </Heading>
        {description && (
          <Text color="var(--muted)" mt="3" maxW="660px">
            {description}
          </Text>
        )}
      </Box>
      {actions && (
        <Flex gap="3" wrap="wrap">
          {actions}
        </Flex>
      )}
    </Flex>
  );
}
export function Panel({
  children,
  ...props
}: {
  children: ReactNode;
  p?: string;
  mb?: string;
  mt?: string;
}) {
  return (
    <Box
      bg="var(--panel)"
      border="1px solid var(--border)"
      borderRadius="xl"
      p="6"
      {...props}
    >
      {children}
    </Box>
  );
}
export function Empty({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <Box textAlign="center" py="14" px="6">
      <Heading size="lg" fontWeight="500">
        {title}
      </Heading>
      <Text color="var(--muted)" mt="3" mb="6">
        {description}
      </Text>
      {action}
    </Box>
  );
}
export function Loading() {
  return (
    <Stack gap="5" aria-label="Loading">
      <Skeleton h="100px" borderRadius="xl" />
      <Skeleton h="240px" borderRadius="xl" />
    </Stack>
  );
}
export function ErrorNotice({
  message,
  retry,
}: {
  message?: string;
  retry?: () => void;
}) {
  if (!message) return null;
  return (
    <Box
      role="alert"
      p="5"
      border="1px solid"
      borderColor="red.400"
      borderRadius="lg"
      mb="6"
    >
      <Text>{message}</Text>
      {retry && (
        <Button mt="3" variant="outline" onClick={retry}>
          Retry
        </Button>
      )}
    </Box>
  );
}
export function Status({ value }: { value: string }) {
  return (
    <Badge
      variant="subtle"
      colorPalette={
        value === "PUBLISHED" || value === "enabled"
          ? "green"
          : value === "DRAFT" || value === "REVIEW_REQUIRED"
            ? "orange"
            : "gray"
      }
      borderRadius="md"
      fontWeight="500"
      textTransform="lowercase"
      px="2.5"
      py="1"
    >
      {value.replaceAll("_", " ")}
    </Badge>
  );
}
export function Select({
  value,
  onChange,
  children,
  label,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
  label: string;
  disabled?: boolean;
}) {
  return (
    <NativeSelect.Root disabled={disabled}>
      <NativeSelect.Field
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        bg="var(--panel)"
      >
        {children}
      </NativeSelect.Field>
      <NativeSelect.Indicator />
    </NativeSelect.Root>
  );
}
export function SchemaForm({
  schema,
  initial,
  onSave,
  label = "Save configuration",
}: {
  schema: ConfigurationSchema;
  initial: JsonObject;
  onSave: (data: JsonObject) => Promise<void>;
  label?: string;
}) {
  const [values, setValues] = useState<JsonObject>(initial),
    [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await onSave(values);
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit}>
      <Stack gap="5">
        {Object.entries(schema.properties ?? {}).map(([key, field]) => (
          <Field.Root key={key} required={schema.required?.includes(key)}>
            <Field.Label>
              {field.title ?? key.replace(/([A-Z])/g, " $1")}
              <Field.RequiredIndicator />
            </Field.Label>
            {field.enum ? (
              <Select
                label={key}
                value={String(values[key] ?? "")}
                onChange={(value) =>
                  setValues({
                    ...values,
                    [key]:
                      field.enum?.find((option) => String(option) === value) ??
                      value,
                  })
                }
              >
                <option value="">Select…</option>
                {field.enum.map((option) => (
                  <option key={String(option)}>{String(option)}</option>
                ))}
              </Select>
            ) : field.type === "boolean" ? (
              <Select
                label={key}
                value={String(values[key] ?? false)}
                onChange={(value) =>
                  setValues({ ...values, [key]: value === "true" })
                }
              >
                <option value="true">Enabled</option>
                <option value="false">Disabled</option>
              </Select>
            ) : field.type === "object" || field.type === "array" ? (
              <JsonField
                value={values[key]}
                onChange={(value) => setValues({ ...values, [key]: value })}
                label={key}
              />
            ) : field.type === "number" || field.type === "integer" ? (
              <Input
                type="number"
                min={field.minimum}
                max={field.maximum}
                step={field.type === "integer" ? 1 : "any"}
                value={String(values[key] ?? "")}
                onChange={(event) =>
                  setValues({ ...values, [key]: Number(event.target.value) })
                }
              />
            ) : (
              <Textarea
                minLength={field.minLength}
                maxLength={field.maxLength}
                value={String(values[key] ?? "")}
                onChange={(event) =>
                  setValues({ ...values, [key]: event.target.value })
                }
                rows={
                  key === "message" || key === "text" || key === "description"
                    ? 4
                    : 2
                }
              />
            )}
            {field.description && (
              <Field.HelperText>{field.description}</Field.HelperText>
            )}
          </Field.Root>
        ))}
        <Button type="submit" alignSelf="start" loading={busy}>
          {label}
        </Button>
      </Stack>
    </form>
  );
}
function JsonField({
  value,
  onChange,
  label,
}: {
  value: JsonObject[string] | undefined;
  onChange: (value: JsonObject[string]) => void;
  label: string;
}) {
  const [text, setText] = useState(JSON.stringify(value ?? [], null, 2)),
    [invalid, setInvalid] = useState(false);
  return (
    <>
      <Textarea
        aria-label={label}
        rows={7}
        fontFamily="mono"
        value={text}
        aria-invalid={invalid}
        onChange={(event) => {
          setText(event.target.value);
          try {
            onChange(JSON.parse(event.target.value));
            setInvalid(false);
            event.target.setCustomValidity("");
          } catch {
            setInvalid(true);
            event.target.setCustomValidity("Enter valid JSON");
          }
        }}
      />
      {invalid && <Text color="red.500">Enter valid JSON before saving.</Text>}
    </>
  );
}
