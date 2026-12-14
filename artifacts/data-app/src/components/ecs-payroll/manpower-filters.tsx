import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { malaysiaToday } from "@workspace/db/calendar";
import {
  timesheetStatus,
  type Cycle,
  type RosterMember,
} from "@workspace/db/ecs-payroll";
import { selectClass } from "./shared";

type ManpowerRow = RosterMember & { status: string };
const pageSize = 50;

export function useTimesheetRoster({ state, config }: Cycle) {
  const { roster, timesheets } = state;
  const { deadline } = config;
  const today = malaysiaToday();
  return useMemo(
    () =>
      roster.map((member) => ({
        ...member,
        status: timesheetStatus(timesheets[member.staffId], deadline, today),
      })),
    [roster, timesheets, deadline, today],
  );
}

export function useManpowerFilters<T extends ManpowerRow>(rows: T[]) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(0);
  const query = search.trim().toLowerCase();
  const matches = useMemo(
    () =>
      query || status
        ? rows.filter(
            ({ staffId, fullName, position, status: rowStatus }) =>
              (!status || rowStatus === status) &&
              (!query ||
                staffId.toLowerCase().includes(query) ||
                fullName.toLowerCase().includes(query) ||
                (position ?? "").toLowerCase().includes(query)),
          )
        : rows,
    [rows, query, status],
  );
  const lastPage = Math.max(0, Math.ceil(matches.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const start = currentPage * pageSize;
  return {
    visibleRows: matches.slice(start, start + pageSize),
    filters: {
      search,
      status,
      onSearch(value: string) {
        setSearch(value);
        setPage(0);
      },
      onStatus(value: string) {
        setStatus(value);
        setPage(0);
      },
      onReset() {
        setSearch("");
        setStatus("");
        setPage(0);
      },
    },
    pagination: {
      currentPage,
      lastPage,
      total: matches.length,
      onPage: setPage,
    },
  };
}

export function ManpowerFilters({
  searchLabel,
  statuses,
  search,
  status,
  onSearch,
  onStatus,
  onReset,
}: {
  searchLabel: string;
  statuses: readonly string[];
  search: string;
  status: string;
  onSearch: (value: string) => void;
  onStatus: (value: string) => void;
  onReset: () => void;
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      <Input
        type="search"
        aria-label={searchLabel}
        placeholder="Search staff ID, name or position"
        className="sm:min-w-60 sm:max-w-sm sm:flex-1"
        value={search}
        onChange={(event) => onSearch(event.target.value)}
      />
      <select
        aria-label="Status Filter"
        className={`${selectClass} sm:w-48`}
        value={status}
        onChange={(event) => onStatus(event.target.value)}
      >
        <option value="">All Statuses</option>
        {statuses.map((value) => (
          <option key={value}>{value}</option>
        ))}
      </select>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-9 self-start sm:self-auto"
        disabled={!search && !status}
        onClick={onReset}
      >
        Reset Filters
      </Button>
    </div>
  );
}

export function ManpowerPagination({
  currentPage,
  lastPage,
  total,
  onPage,
}: {
  currentPage: number;
  lastPage: number;
  total: number;
  onPage: (page: number) => void;
}) {
  if (!lastPage) return null;
  const firstRow = currentPage * pageSize + 1;
  const lastRow = Math.min((currentPage + 1) * pageSize, total);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <p aria-live="polite" className="text-muted-foreground">
        {firstRow}–{lastRow} of {total} manpower
      </p>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={currentPage === 0}
          onClick={() => onPage(currentPage - 1)}
        >
          Previous page
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={currentPage === lastPage}
          onClick={() => onPage(currentPage + 1)}
        >
          Next page
        </Button>
      </div>
    </div>
  );
}
