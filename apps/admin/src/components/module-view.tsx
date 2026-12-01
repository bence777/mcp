import { useState, type FormEvent } from "react";
import {
  Box,
  Button,
  Dialog,
  Field,
  Flex,
  Grid,
  Heading,
  Input,
  NativeSelect,
  Portal,
  Stack,
  Table,
  Text,
  Textarea,
} from "@chakra-ui/react";
import type { JsonObject, ViewNode } from "@evolving/sdk";
import { api, useResource } from "../lib/api";
import type { RecordsResult } from "../lib/types";
import {
  Empty,
  ErrorNotice,
  Panel,
  SchemaForm,
  Select,
  Status,
  notify,
  report,
} from "./ui";

export interface ViewContext {
  projectId: string;
  moduleSlug: string;
  configuration: JsonObject;
  admin?: boolean;
}
const safeHref = (value: unknown) =>
  typeof value === "string" && /^(https?:\/\/|\/(?!\/)|mailto:|#)/.test(value)
    ? value
    : "#";
function FormView({ node, context }: { node: ViewNode; context: ViewContext }) {
  const [busy, setBusy] = useState(false),
    [success, setSuccess] = useState(false),
    [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = event.currentTarget,
      data: Record<string, unknown> = Object.fromEntries(new FormData(form));
    for (const input of form.querySelectorAll<HTMLInputElement>(
      'input[type="number"]',
    )) {
      if (input.value.trim() === "") delete data[input.name];
      else data[input.name] = Number(input.value);
    }
    try {
      await api(
        `/projects/${context.projectId}/data/${context.moduleSlug}/${node.props.collection}`,
        "POST",
        { data },
      );
      setSuccess(true);
      form.reset();
      notify("Record saved");
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (success)
    return (
      <Box
        role="status"
        p="6"
        border="1px solid var(--border)"
        borderRadius="lg"
      >
        <Text>
          {String(
            context.configuration.successMessage ??
              "Your submission has been received.",
          )}
        </Text>
        <Button
          mt="4"
          variant="outline"
          size="sm"
          onClick={() => setSuccess(false)}
        >
          Send another
        </Button>
      </Box>
    );
  return (
    <form onSubmit={submit}>
      <Stack gap="5">
        {node.children.map((child, i) => (
          <ModuleView key={i} node={child} context={context} />
        ))}
        <ErrorNotice message={error} />
        <Button loading={busy} type="submit" alignSelf="start">
          {node.props.label ?? "Submit"}
        </Button>
      </Stack>
    </form>
  );
}
function SourceTable({
  node,
  context,
}: {
  node: ViewNode;
  context: ViewContext;
}) {
  const resource = useResource<RecordsResult>(
    `/projects/${context.projectId}/data-sources/${node.props.dataSource}?limit=100`,
  );
  const columns =
    node.props.columns ?? Object.keys(resource.data?.schema.properties ?? {});
  return (
    <Stack gap="3">
      <ErrorNotice message={resource.error} />
      <Text color="var(--muted)" fontSize="sm">
        Read-only source · Up to 100 approved records. This is a bounded sample.
      </Text>
      <Table.ScrollArea>
        <Table.Root>
          <Table.Header>
            <Table.Row>
              {columns.map((column) => (
                <Table.ColumnHeader key={column}>{column}</Table.ColumnHeader>
              ))}
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {resource.data?.items.map((row) => (
              <Table.Row key={row.id}>
                {columns.map((column) => (
                  <Table.Cell key={column}>
                    {String(row.data[column] ?? "—")}
                  </Table.Cell>
                ))}
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Root>
      </Table.ScrollArea>
    </Stack>
  );
}
function RecordsTable({
  node,
  context,
}: {
  node: ViewNode;
  context: ViewContext;
}) {
  const [query, setQuery] = useState(""),
    [page, setPage] = useState(1),
    [filter, setFilter] = useState(""),
    [editing, setEditing] = useState<{ id?: string; data: JsonObject } | null>(
      null,
    ),
    [deleting, setDeleting] = useState<string | null>(null);
  const base = `/projects/${context.projectId}/data/${context.moduleSlug}/${node.props.collection}`;
  const [filterKey, setFilterKey] = useState("");
  const resource = useResource<RecordsResult>(
    context.admin
      ? `${base}?q=${encodeURIComponent(query)}&page=${page}&filters=${encodeURIComponent(JSON.stringify(filter && filterKey ? { [filterKey]: filter } : {}))}`
      : null,
  );
  if (!context.admin)
    return (
      <Text color="var(--muted)">
        This collection is available in the admin workspace.
      </Text>
    );
  const fields = resource.data?.schema.properties ?? {},
    columns = node.props.columns ?? Object.keys(fields);
  const enums = Object.entries(fields).filter(([, field]) => field.enum);
  return (
    <Stack gap="5">
      <Flex gap="3" wrap="wrap">
        <Input
          aria-label="Search records"
          placeholder="Search records…"
          flex="1"
          minW="180px"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(1);
          }}
        />
        {enums.map(([key, field]) => (
          <Box key={key} minW="150px">
            <Select
              label={`Filter ${key}`}
              value={filterKey === key ? filter : ""}
              onChange={(value) => {
                setFilterKey(key);
                setFilter(value);
                setPage(1);
              }}
            >
              <option value="">All {key}</option>
              {field.enum?.map((value) => (
                <option key={String(value)} value={String(value)}>
                  {String(value)}
                </option>
              ))}
            </Select>
          </Box>
        ))}
        <Button
          variant="outline"
          onClick={() => {
            const defaults: JsonObject = {};
            for (const [key, field] of Object.entries(fields)) {
              if (field.default !== undefined) defaults[key] = field.default;
              else if (resource.data?.schema.required?.includes(key))
                defaults[key] =
                  field.enum?.[0] ??
                  (field.type === "boolean"
                    ? false
                    : field.type === "number" || field.type === "integer"
                      ? 0
                      : "");
            }
            setEditing({ data: defaults });
          }}
        >
          New record
        </Button>
      </Flex>
      <ErrorNotice message={resource.error} retry={resource.refresh} />
      {editing && resource.data && (
        <Panel>
          <Flex justify="space-between" mb="5">
            <Heading size="lg">
              {editing.id ? "Edit record" : "Create record"}
            </Heading>
            <Button variant="ghost" size="sm" onClick={() => setEditing(null)}>
              Close
            </Button>
          </Flex>
          <SchemaForm
            label="Save record"
            key={editing.id ?? "new"}
            schema={resource.data.schema}
            initial={editing.data}
            onSave={async (data) => {
              await api(
                editing.id ? `${base}/${editing.id}` : base,
                editing.id ? "PATCH" : "POST",
                { data },
              );
              setEditing(null);
              resource.refresh();
              notify("Record saved");
            }}
          />
        </Panel>
      )}
      {resource.loading ? (
        <Text color="var(--muted)">Loading records…</Text>
      ) : resource.data?.items.length ? (
        <Table.ScrollArea border="1px solid var(--border)" borderRadius="lg">
          <Table.Root>
            <Table.Header>
              <Table.Row bg="transparent">
                {columns.map((column) => (
                  <Table.ColumnHeader key={column} px="4" py="4">
                    {column}
                  </Table.ColumnHeader>
                ))}
                <Table.ColumnHeader>Actions</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {resource.data.items.map((record) => (
                <Table.Row key={record.id} bg="transparent">
                  {columns.map((column) => (
                    <Table.Cell key={column} px="4" py="4" maxW="240px">
                      <Text truncate title={String(record.data[column] ?? "")}>
                        {fields[column]?.enum ? (
                          <Status value={String(record.data[column] ?? "")} />
                        ) : (
                          String(record.data[column] ?? "—")
                        )}
                      </Text>
                    </Table.Cell>
                  ))}
                  <Table.Cell>
                    <Flex gap="2">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setEditing({ id: record.id, data: record.data })
                        }
                      >
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setDeleting(record.id)}
                      >
                        Delete
                      </Button>
                    </Flex>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
        </Table.ScrollArea>
      ) : (
        <Empty
          title="No records yet"
          description={
            query || filter
              ? "Adjust your search or filters."
              : "New submissions and records will appear here."
          }
        />
      )}
      <Flex justify="space-between" align="center">
        <Text fontSize="13px" color="var(--muted)">
          {resource.data?.total ?? "—"} records · page {page}
        </Text>
        <Flex gap="2">
          <Button
            size="sm"
            variant="outline"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={
              !resource.data ||
              page * resource.data.limit >= resource.data.total
            }
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </Flex>
      </Flex>
      <Dialog.Root
        open={!!deleting}
        onOpenChange={(event) => {
          if (!event.open) setDeleting(null);
        }}
      >
        <Portal>
          <Dialog.Backdrop />
          <Dialog.Positioner>
            <Dialog.Content bg="var(--panel)">
              <Dialog.Header>
                <Dialog.Title>Delete record?</Dialog.Title>
              </Dialog.Header>
              <Dialog.Body>
                This record will be permanently removed from this project.
              </Dialog.Body>
              <Dialog.Footer>
                <Button variant="outline" onClick={() => setDeleting(null)}>
                  Cancel
                </Button>
                <Button
                  onClick={async () => {
                    try {
                      await api(`${base}/${deleting}`, "DELETE");
                      setDeleting(null);
                      resource.refresh();
                      notify("Record deleted");
                    } catch (error) {
                      report(error);
                    }
                  }}
                >
                  Delete record
                </Button>
              </Dialog.Footer>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>
    </Stack>
  );
}
function Metric({ node, context }: { node: ViewNode; context: ViewContext }) {
  const { data, error } = useResource<RecordsResult>(
    context.admin && (node.props.collection || node.props.dataSource)
      ? node.props.dataSource
        ? `/projects/${context.projectId}/data-sources/${node.props.dataSource}?limit=100`
        : `/projects/${context.projectId}/data/${context.moduleSlug}/${node.props.collection}?limit=100`
      : null,
  );
  if (error) return <ErrorNotice message={error} />;
  if (node.kind === "Stat")
    return (
      <Panel>
        <Text color="var(--muted)" fontSize="14px">
          {node.props.title ?? "Records"}
        </Text>
        <Heading fontSize="36px" fontWeight="400" mt="3">
          {data
            ? node.props.aggregation === "sum"
              ? data.items.reduce(
                  (total, row) =>
                    total +
                    (typeof row.data[node.props.valueField ?? ""] === "number"
                      ? Number(row.data[node.props.valueField ?? ""])
                      : 0),
                  0,
                )
              : data.total
            : node.props.collection
              ? "—"
              : (node.props.value ?? "—")}
        </Heading>
        {node.props.aggregation === "sum" && (
          <Text fontSize="sm" color="var(--muted)">
            Sum of up to 100 loaded records.
          </Text>
        )}
      </Panel>
    );
  const field =
    node.props.name ??
    Object.entries(data?.schema.properties ?? {}).find(
      ([, schema]) => schema.enum,
    )?.[0];
  const counts: Record<string, number> = {};
  for (const row of data?.items ?? []) {
    const key = String(row.data[field ?? ""] ?? "Other");
    const amount =
      node.props.aggregation === "sum"
        ? Number(row.data[node.props.valueField ?? ""] ?? 0)
        : 1;
    counts[key] = (counts[key] ?? 0) + (Number.isFinite(amount) ? amount : 0);
  }
  return (
    <Panel>
      <Heading size="lg" mb="5">
        {node.props.title ?? "Record distribution"}
      </Heading>
      {Object.keys(counts).length ? (
        <Stack gap="4">
          {Object.entries(counts).map(([label, count]) => (
            <Box key={label}>
              <Flex justify="space-between">
                <Text fontSize="14px">{label}</Text>
                <Text fontSize="14px">{count}</Text>
              </Flex>
              <Box mt="2" h="7px" bg="var(--active)" borderRadius="full">
                <Box
                  h="100%"
                  bg="var(--fg)"
                  borderRadius="full"
                  w={`${(Math.abs(count) / Math.max(1, ...Object.values(counts).map(Math.abs))) * 100}%`}
                />
              </Box>
            </Box>
          ))}
        </Stack>
      ) : (
        <Text color="var(--muted)">No data available.</Text>
      )}
      <Text fontSize="12px" mt="4" color="var(--muted)">
        Based on up to 100 loaded records; this is a bounded sample, not a
        complete financial report.
      </Text>
    </Panel>
  );
}
function FormattedText({ text }: { text: string }) {
  return (
    <Stack gap="3">
      {text.split("\n").map((line, i) =>
        line.startsWith("## ") ? (
          <Heading key={i} size="lg">
            {line.slice(3)}
          </Heading>
        ) : (
          <Text
            key={i}
            whiteSpace="pre-wrap"
            lineHeight="1.9"
            color="var(--muted)"
          >
            {line
              .split(/(\*\*[^*]+\*\*)/)
              .map((part, j) =>
                part.startsWith("**") ? (
                  <strong key={j}>{part.slice(2, -2)}</strong>
                ) : (
                  part
                ),
              )}
          </Text>
        ),
      )}
    </Stack>
  );
}
export function ModuleView({
  node,
  context,
}: {
  node: ViewNode;
  context: ViewContext;
}) {
  const props = node.props,
    configured = props.configKey
      ? context.configuration[props.configKey]
      : undefined;
  const text = String(configured ?? props.text ?? props.title ?? "");
  const children = node.children.map((child, i) => (
    <ModuleView key={i} node={child} context={context} />
  ));
  switch (node.kind) {
    case "Heading":
      return (
        <Heading
          fontWeight="500"
          fontSize={context.admin ? "26px" : "clamp(28px, 4vw, 52px)"}
          letterSpacing="-0.04em"
          lineHeight="1.2"
        >
          {text}
        </Heading>
      );
    case "Text":
      return <FormattedText text={text} />;
    case "Card":
      return (
        <Panel>
          <Stack gap="5">{children}</Stack>
        </Panel>
      );
    case "Stack":
      return <Stack gap="6">{children}</Stack>;
    case "Grid": {
      const items = Array.isArray(configured) ? configured : props.items;
      return (
        <Grid
          templateColumns={{
            base: "1fr",
            md: "repeat(2, 1fr)",
            xl: "repeat(3, 1fr)",
          }}
          gap="5"
        >
          {items
            ? items.map((item, i) => (
                <Panel key={i}>
                  <Heading size="lg" mb="3">
                    {String((item as JsonObject).title ?? "")}
                  </Heading>
                  <Text color="var(--muted)" lineHeight="1.8">
                    {String((item as JsonObject).text ?? "")}
                  </Text>
                </Panel>
              ))
            : children}
        </Grid>
      );
    }
    case "Form":
      return <FormView node={node} context={context} />;
    case "Input":
      return (
        <Field.Root required={props.required}>
          <Field.Label>
            {props.label ?? props.name}
            <Field.RequiredIndicator />
          </Field.Label>
          {props.inputType === "textarea" ? (
            <Textarea
              name={props.name}
              required={props.required}
              maxLength={5000}
              rows={5}
            />
          ) : (
            <Input
              name={props.name}
              required={props.required}
              type={props.inputType ?? "text"}
              maxLength={3000}
            />
          )}
        </Field.Root>
      );
    case "Select":
      return (
        <Field.Root required={props.required}>
          <Field.Label>{props.label ?? props.name}</Field.Label>
          <NativeSelect.Root>
            <NativeSelect.Field name={props.name}>
              <option value="">Select…</option>
              {props.options?.map((option) => (
                <option key={option}>{option}</option>
              ))}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
        </Field.Root>
      );
    case "Button":
      return props.href ? (
        <Button asChild alignSelf="start">
          <a href={safeHref(context.configuration.href ?? props.href)}>
            {configured
              ? String(configured)
              : (props.label ?? props.text ?? "Continue")}
          </a>
        </Button>
      ) : (
        <Button type="submit" alignSelf="start">
          {props.label ?? text}
        </Button>
      );
    case "Table":
      return node.props.dataSource ? (
        <SourceTable node={node} context={context} />
      ) : (
        <RecordsTable node={node} context={context} />
      );
    case "Stat":
    case "Chart":
      return <Metric node={node} context={context} />;
    case "EmptyState":
      return (
        <Empty
          title={props.title ?? "Nothing here yet"}
          description={props.text ?? ""}
        />
      );
  }
}
export function CodeView(_props: {
  checksum: string;
  entrypoint: string;
  context: ViewContext;
}) {
  return (
    <Text>
      Executable module {_props.entrypoint} is blocked. Install a declarative
      admin module.
    </Text>
  );
}
