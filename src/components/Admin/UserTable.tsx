import { useMemo, useState } from 'react';

import { Avatar, Box, Chip, Stack, Typography } from '@mui/material';
import type { GridColDef, GridRowSelectionModel } from '@mui/x-data-grid';
import { Alert, Badge, Button, Group, Modal, Text } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { setPlayerActive, setUserAdmin, usersQuery } from '@/app/API/adminFunctions';
import { keys } from '@/app/API/queryKeys';
import { useAuth } from '@/app/context/auth/useAuth';
import type { User } from '@/types/users';
import GenericTable from '@/components/shared/GenericTable';

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function getInitials(user: User): string {
  return `${user.firstName[0] ?? ''}${user.lastName[0] ?? ''}`.toUpperCase();
}

function getRole(user: User): string {
  if (user.isSystemAdmin) return 'System Admin';
  return user.isAdmin ? 'Admin' : 'Member';
}

type UserChange = { kind: 'role' | 'status'; user: User };

export default function UserTable() {
  const queryClient = useQueryClient();
  const { user: currentUser } = useAuth();
  const [target, setTarget] = useState<UserChange | null>(null);
  const [rowSelectionModel, setRowSelectionModel] = useState<GridRowSelectionModel>(() => ({
    type: 'include',
    ids: new Set(),
  }));

  const { data: users = [], isLoading, isError } = useQuery(usersQuery);
  const changeUser = useMutation({
    mutationFn: ({ kind, user }: UserChange) =>
      kind === 'role' ? setUserAdmin(user.id, !user.isAdmin) : setPlayerActive(user.id, !user.isActive),
    onSuccess: async (updated, change) => {
      await queryClient.cancelQueries({ queryKey: keys.users });
      queryClient.setQueryData<User[]>(keys.users, (current) =>
        current?.map((user) => (user.id === updated.id ? updated : user)),
      );
      setTarget(null);
      if (updated.id === currentUser?.id) {
        await queryClient.cancelQueries({ queryKey: keys.profile });
        if (change.kind === 'role') {
          await queryClient.cancelQueries({ queryKey: keys.schedules });
          queryClient.removeQueries({ queryKey: keys.schedules });
          queryClient.removeQueries({ queryKey: ['admin'] });
        }
        queryClient.setQueryData(keys.profile, updated);
      }
    },
  });

  function closeDialog() {
    if (changeUser.isPending) return;
    changeUser.reset();
    setTarget(null);
  }

  const columns = useMemo<GridColDef<User>[]>(
    () => [
      {
        field: 'fullName',
        headerName: 'User',
        minWidth: 240,
        flex: 1.3,
        sortable: true,
        filterable: false,
        valueGetter: (_value, row) => `${row.firstName} ${row.lastName}`,
        renderCell: ({ row }) => (
          <Box sx={{ display: 'flex', alignItems: 'center', height: '100%', width: '100%', py: 0.5 }}>
            <Stack direction="row" spacing={1.25} alignItems="center">
              <Avatar
                sx={{
                  width: 36,
                  height: 36,
                  bgcolor: row.isAdmin
                    ? 'var(--app-admin-table-admin-avatar-bg)'
                    : 'var(--app-admin-table-member-avatar-bg)',
                  color: 'var(--mantine-color-white)',
                }}
              >
                {getInitials(row)}
              </Avatar>
              <Box sx={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 0.15 }}>
                <Typography variant="body2" fontWeight={700} lineHeight={1.15}>
                  {row.firstName} {row.lastName}
                </Typography>
                <Typography variant="caption" sx={{ color: 'var(--app-admin-table-muted-text)' }} lineHeight={1.15}>
                  {row.phone}
                </Typography>
              </Box>
            </Stack>
          </Box>
        ),
      },
      {
        field: 'username',
        headerName: 'Username',
        minWidth: 150,
        flex: 0.8,
      },
      {
        field: 'email',
        headerName: 'Email',
        minWidth: 220,
        flex: 1.2,
      },
      {
        field: 'role',
        headerName: 'Role',
        minWidth: 205,
        flex: 0.7,
        valueGetter: (_value, row) => getRole(row),
        renderCell: ({ row, hasFocus }) => (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, height: '100%', width: '100%' }}>
            <Chip
              label={getRole(row)}
              size="small"
              variant={row.isAdmin ? 'filled' : 'outlined'}
              sx={{
                fontWeight: 600,
                bgcolor: row.isAdmin ? 'var(--app-admin-table-admin-role-bg)' : 'transparent',
                color: row.isAdmin
                  ? 'var(--app-admin-table-admin-role-text)'
                  : 'var(--app-admin-table-member-role-text)',
                borderColor: row.isAdmin
                  ? 'var(--app-admin-table-admin-role-border)'
                  : 'var(--app-admin-table-member-role-border)',
              }}
            />
            {!row.isSystemAdmin && (
              <Button
                size="compact-sm"
                variant="light"
                color={row.isAdmin ? 'red' : undefined}
                tabIndex={hasFocus ? 0 : -1}
                aria-label={`${row.isAdmin ? 'Remove admin access from' : 'Grant admin access to'} ${row.username}`}
                onClick={() => setTarget({ kind: 'role', user: row })}
              >
                {row.isAdmin ? 'Remove Admin' : 'Grant Admin'}
              </Button>
            )}
          </Box>
        ),
      },
      {
        field: 'status',
        headerName: 'Status',
        minWidth: 255,
        flex: 1,
        sortable: false,
        valueGetter: (_value, row) =>
          [row.isActive ? 'Active' : 'Inactive', row.isVerified ? 'Verified' : 'Pending verification'].join(' '),
        renderCell: ({ row, hasFocus }) => (
          <Box sx={{ display: 'flex', alignItems: 'center', height: '100%', width: '100%' }}>
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
              <Chip
                label={row.isActive ? 'Active' : 'Inactive'}
                size="small"
                variant="outlined"
                sx={{
                  fontWeight: 600,
                  color: row.isActive ? 'var(--app-admin-table-active-text)' : 'var(--app-admin-table-inactive-text)',
                  borderColor: row.isActive
                    ? 'var(--app-admin-table-active-border)'
                    : 'var(--app-admin-table-inactive-border)',
                  bgcolor: row.isActive ? 'var(--app-admin-table-active-bg)' : 'var(--app-admin-table-inactive-bg)',
                }}
              />
              <Chip
                label={row.isVerified ? 'Verified' : 'Pending'}
                size="small"
                variant="outlined"
                sx={{
                  fontWeight: 600,
                  color: row.isVerified
                    ? 'var(--app-admin-table-verified-text)'
                    : 'var(--app-admin-table-pending-text)',
                  borderColor: row.isVerified
                    ? 'var(--app-admin-table-verified-border)'
                    : 'var(--app-admin-table-pending-border)',
                  bgcolor: row.isVerified ? 'var(--app-admin-table-verified-bg)' : 'var(--app-admin-table-pending-bg)',
                }}
              />
              {row.isPlayer && (
                <Button
                  size="compact-sm"
                  variant="light"
                  tabIndex={hasFocus ? 0 : -1}
                  aria-label={`${row.isActive ? 'Deactivate' : 'Activate'} player ${row.username}`}
                  onClick={() => setTarget({ kind: 'status', user: row })}
                >
                  {row.isActive ? 'Deactivate' : 'Activate'}
                </Button>
              )}
            </Stack>
          </Box>
        ),
      },
      {
        field: 'createdAt',
        headerName: 'Created',
        type: 'dateTime',
        minWidth: 160,
        flex: 0.8,
        valueGetter: (_value, row) => new Date(row.createdAt),
        renderCell: ({ row }) => (
          <Box sx={{ display: 'flex', alignItems: 'center', height: '100%', width: '100%' }}>
            <Typography variant="body2">{formatDate(row.createdAt)}</Typography>
          </Box>
        ),
      },
      {
        field: 'updatedAt',
        headerName: 'Last Updated',
        type: 'dateTime',
        minWidth: 160,
        flex: 0.9,
        valueGetter: (_value, row) => new Date(row.updatedAt),
        renderCell: ({ row }) => (
          <Box sx={{ display: 'flex', alignItems: 'center', height: '100%', width: '100%' }}>
            <Typography variant="body2">{formatDate(row.updatedAt)}</Typography>
          </Box>
        ),
      },
    ],
    [],
  );

  if (isError && !users.length) {
    return (
      <Alert color="red" title="Error">
        Failed to load users. Please try again.
      </Alert>
    );
  }

  const headerRight = (
    <Group gap="xs">
      <Badge
        variant="outline"
        style={{
          background: 'var(--app-admin-table-summary-chip-bg)',
          color: 'var(--app-admin-table-summary-chip-text)',
          borderColor: 'var(--app-admin-table-summary-chip-border)',
          fontWeight: 600,
        }}
      >
        {users.length} users
      </Badge>
      <Badge
        variant={rowSelectionModel.ids.size ? 'filled' : 'outline'}
        style={{
          background: rowSelectionModel.ids.size ? 'var(--app-admin-table-summary-selected-bg)' : 'transparent',
          color: rowSelectionModel.ids.size
            ? 'var(--app-admin-table-summary-selected-text)'
            : 'var(--app-admin-table-member-role-text)',
          borderColor: rowSelectionModel.ids.size
            ? 'var(--app-admin-table-summary-selected-border)'
            : 'var(--app-admin-table-member-role-border)',
          fontWeight: 600,
        }}
      >
        {rowSelectionModel.ids.size ? `${rowSelectionModel.ids.size} selected` : 'No rows selected'}
      </Badge>
    </Group>
  );

  const changingRole = target?.kind === 'role';
  const removingAccess = changingRole ? target.user.isAdmin : target?.user.isActive;
  const action = changingRole
    ? removingAccess
      ? 'Remove Admin'
      : 'Grant Admin'
    : removingAccess
      ? 'Deactivate Player'
      : 'Activate Player';

  return (
    <>
      <GenericTable
        tableId="admin-users"
        title="Users"
        description="Search, sort, select, and export the admin user list."
        rows={users}
        columns={columns}
        loading={isLoading}
        checkboxSelection
        rowSelectionModel={rowSelectionModel}
        onRowSelectionModelChange={setRowSelectionModel}
        rowHeight={74}
        defaultPageSize={10}
        pageSizeOptions={[5, 10, 25]}
        initialSort={{ field: 'createdAt', sort: 'desc' }}
        csvFileName="admin-users"
        headerRight={headerRight}
      />
      <Modal opened={target !== null} onClose={closeDialog} title={action}>
        {target && (
          <Stack spacing={2}>
            <Text>
              {changingRole
                ? removingAccess
                  ? 'Remove admin access from'
                  : 'Grant admin access to'
                : removingAccess
                  ? 'Deactivate'
                  : 'Activate'}{' '}
              <strong>{target.user.username}</strong> ({target.user.email})?
            </Text>
            {!changingRole && removingAccess && (
              <Text size="sm" c="dimmed">
                They can still view picks and results. Submissions will be paused.
              </Text>
            )}
            {changeUser.isError && <Alert color="red">{changeUser.error.message}</Alert>}
            <Group justify="flex-end">
              <Button variant="default" onClick={closeDialog} disabled={changeUser.isPending}>
                Cancel
              </Button>
              <Button
                color={removingAccess ? 'red' : undefined}
                loading={changeUser.isPending}
                onClick={() => changeUser.mutate(target)}
              >
                {action}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </>
  );
}
