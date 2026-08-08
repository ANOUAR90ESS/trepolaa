import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { ALL_PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, SYSTEM_ROLES } from "@wms/shared";

const prisma = new PrismaClient();

const DEMO_PASSWORD = "Passw0rd!"; // demo-only credential, see docs/DECISIONS.md

async function main() {
  console.log("Seeding permission catalog...");
  for (const code of ALL_PERMISSIONS) {
    await prisma.permission.upsert({ where: { code }, update: {}, create: { code } });
  }

  console.log("Seeding demo company...");
  const company = await prisma.company.upsert({
    where: { slug: "acme-logistics" },
    update: {},
    create: { name: "Acme Logistics", slug: "acme-logistics" },
  });

  console.log("Seeding roles...");
  const roleByName: Record<string, { id: string }> = {};
  for (const roleName of Object.values(SYSTEM_ROLES)) {
    const role = await prisma.role.upsert({
      where: { companyId_name: { companyId: company.id, name: roleName } },
      update: {},
      create: { companyId: company.id, name: roleName, isSystem: true },
    });
    roleByName[roleName] = role;

    const permCodes = DEFAULT_ROLE_PERMISSIONS[roleName as keyof typeof DEFAULT_ROLE_PERMISSIONS];
    const perms = await prisma.permission.findMany({ where: { code: { in: permCodes } } });
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    await prisma.rolePermission.createMany({
      data: perms.map((p) => ({ roleId: role.id, permissionId: p.id })),
      skipDuplicates: true,
    });
  }

  console.log("Seeding warehouse, zones and locations...");
  const warehouse = await prisma.warehouse.upsert({
    where: { companyId_code: { companyId: company.id, code: "W01" } },
    update: {},
    create: { companyId: company.id, code: "W01", name: "Barcelona W01", address: "Zona Franca, Barcelona", timezone: "Europe/Madrid" },
  });

  const zoneA = await prisma.zone.upsert({
    where: { warehouseId_code: { warehouseId: warehouse.id, code: "A" } },
    update: {},
    create: { warehouseId: warehouse.id, code: "A", name: "Zone A - Fast movers" },
  });

  const aisle = await prisma.location.upsert({
    where: { barcode: "A-04" },
    update: {},
    create: { zoneId: zoneA.id, type: "AISLE", code: "A-04", barcode: "A-04" },
  });
  const rack = await prisma.location.upsert({
    where: { barcode: "A-04-R12" },
    update: {},
    create: { zoneId: zoneA.id, parentId: aisle.id, type: "RACK", code: "A-04-R12", barcode: "A-04-R12" },
  });
  const shelf = await prisma.location.upsert({
    where: { barcode: "A-04-R12-S03" },
    update: {},
    create: { zoneId: zoneA.id, parentId: rack.id, type: "SHELF", code: "A-04-R12-S03", barcode: "A-04-R12-S03" },
  });
  const bin = await prisma.location.upsert({
    where: { barcode: "A-04-R12-S03-B08" },
    update: {},
    create: { zoneId: zoneA.id, parentId: shelf.id, type: "BIN", code: "A-04-R12-S03-B08", barcode: "A-04-R12-S03-B08" },
  });
  const receivingBin = await prisma.location.upsert({
    where: { barcode: "RCV-01" },
    update: {},
    create: { zoneId: zoneA.id, type: "BIN", code: "RCV-01", barcode: "RCV-01", isPickable: false },
  });

  console.log("Seeding department & team...");
  const department = await prisma.department.upsert({
    where: { companyId_name: { companyId: company.id, name: "Warehouse Operations" } },
    update: {},
    create: { companyId: company.id, name: "Warehouse Operations" },
  });
  const team = await prisma.team.upsert({
    where: { companyId_name: { companyId: company.id, name: "Picking Team Alpha" } },
    update: {},
    create: { companyId: company.id, departmentId: department.id, name: "Picking Team Alpha" },
  });

  console.log("Seeding category, supplier and products...");
  const category = await prisma.category.upsert({
    where: { companyId_name: { companyId: company.id, name: "Electronics" } },
    update: {},
    create: { companyId: company.id, name: "Electronics" },
  });
  const supplier = await prisma.supplier.create({
    data: { companyId: company.id, name: "Global Parts Supplier", email: "orders@globalparts.example" },
  });

  const product1 = await prisma.product.upsert({
    where: { companyId_sku: { companyId: company.id, sku: "SKU-8821" } },
    update: {},
    create: {
      companyId: company.id, sku: "SKU-8821", barcode: "0088210000217", name: "Wireless Mouse",
      categoryId: category.id, supplierId: supplier.id, minStock: 20, maxStock: 500,
    },
  });
  const product2 = await prisma.product.upsert({
    where: { companyId_sku: { companyId: company.id, sku: "SKU-4471" } },
    update: {},
    create: {
      companyId: company.id, sku: "SKU-4471", barcode: "0044710000924", name: "USB-C Cable 2m",
      categoryId: category.id, supplierId: supplier.id, minStock: 50, maxStock: 1000,
    },
  });

  // Prisma's generated compound-unique input doesn't accept `null` for
  // optional key parts on upsert, so seed inventory rows with a plain
  // findFirst-then-create/update instead (recordMovement in
  // services/inventory.service.ts uses the same pattern for the same
  // reason).
  async function seedInventory(productId: string, locationId: string, quantityOnHand: number) {
    const existing = await prisma.inventory.findFirst({
      where: { productId, locationId, batchNumber: null, serialNumber: null },
    });
    if (existing) {
      await prisma.inventory.update({ where: { id: existing.id }, data: { quantityOnHand } });
    } else {
      await prisma.inventory.create({ data: { productId, locationId, warehouseId: warehouse.id, quantityOnHand } });
    }
  }

  await seedInventory(product1.id, bin.id, 120);
  await seedInventory(product2.id, bin.id, 8); // intentionally below minStock to demo low-stock alerts

  console.log("Seeding demo users (one per role)...");
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);

  async function upsertUserWithEmployee(opts: {
    email: string;
    fullName: string;
    employeeCode: string;
    roleNames: string[];
    warehouseId?: string;
    teamId?: string;
    departmentId?: string;
    isSuperAdmin?: boolean;
  }) {
    const user = await prisma.user.upsert({
      where: { companyId_email: { companyId: company.id, email: opts.email } },
      update: {},
      create: { companyId: company.id, email: opts.email, passwordHash, isSuperAdmin: !!opts.isSuperAdmin },
    });

    await prisma.userRole.deleteMany({ where: { userId: user.id } });
    for (const roleName of opts.roleNames) {
      await prisma.userRole.create({ data: { userId: user.id, roleId: roleByName[roleName].id } });
    }

    await prisma.employee.upsert({
      where: { userId: user.id },
      update: {},
      create: {
        companyId: company.id,
        userId: user.id,
        employeeCode: opts.employeeCode,
        fullName: opts.fullName,
        departmentId: opts.departmentId,
        teamId: opts.teamId,
        warehouseId: opts.warehouseId,
        shift: "MORNING",
      },
    });
    return user;
  }

  await upsertUserWithEmployee({
    email: "superadmin@acme.test", fullName: "Sam SuperAdmin", employeeCode: "EMP-0001",
    roleNames: [SYSTEM_ROLES.SUPER_ADMIN], isSuperAdmin: true,
  });
  await upsertUserWithEmployee({
    email: "admin@acme.test", fullName: "Alex Admin", employeeCode: "EMP-0002",
    roleNames: [SYSTEM_ROLES.ADMIN],
  });
  const managerUser = await upsertUserWithEmployee({
    email: "manager@acme.test", fullName: "Maria Manager", employeeCode: "EMP-0003",
    roleNames: [SYSTEM_ROLES.WAREHOUSE_MANAGER], warehouseId: warehouse.id,
  });
  await prisma.userWarehouseAccess.upsert({
    where: { userId_warehouseId: { userId: managerUser.id, warehouseId: warehouse.id } },
    update: {},
    create: { userId: managerUser.id, warehouseId: warehouse.id },
  });

  const supervisorEmployee = await upsertUserWithEmployee({
    email: "supervisor@acme.test", fullName: "Sofia Supervisor", employeeCode: "EMP-0004",
    roleNames: [SYSTEM_ROLES.SUPERVISOR], warehouseId: warehouse.id, departmentId: department.id, teamId: team.id,
  });
  await prisma.team.update({
    where: { id: team.id },
    data: { supervisorId: (await prisma.employee.findUnique({ where: { userId: supervisorEmployee.id } }))!.id },
  });

  await upsertUserWithEmployee({
    email: "picker@acme.test", fullName: "Pablo Picker", employeeCode: "EMP-0005",
    roleNames: [SYSTEM_ROLES.PICKER], warehouseId: warehouse.id, departmentId: department.id, teamId: team.id,
  });
  await upsertUserWithEmployee({
    email: "packer@acme.test", fullName: "Paula Packer", employeeCode: "EMP-0006",
    roleNames: [SYSTEM_ROLES.PACKER], warehouseId: warehouse.id, departmentId: department.id,
  });
  await upsertUserWithEmployee({
    email: "receiver@acme.test", fullName: "Rita Receiver", employeeCode: "EMP-0007",
    roleNames: [SYSTEM_ROLES.RECEIVER], warehouseId: warehouse.id, departmentId: department.id,
  });
  // Demonstrates controlled role-switching: this employee legitimately
  // holds two roles and can switch workspace between them post-login.
  await upsertUserWithEmployee({
    email: "multirole@acme.test", fullName: "Iris Inventory", employeeCode: "EMP-0008",
    roleNames: [SYSTEM_ROLES.PICKER, SYSTEM_ROLES.INVENTORY_WORKER], warehouseId: warehouse.id, departmentId: department.id,
  });

  console.log("Seeding customer account...");
  const customerUser = await prisma.user.upsert({
    where: { companyId_email: { companyId: company.id, email: "customer@acme.test" } },
    update: {},
    create: { companyId: company.id, email: "customer@acme.test", passwordHash },
  });
  await prisma.userRole.deleteMany({ where: { userId: customerUser.id } });
  await prisma.userRole.create({ data: { userId: customerUser.id, roleId: roleByName[SYSTEM_ROLES.CUSTOMER].id } });
  const customer = await prisma.customerAccount.upsert({
    where: { userId: customerUser.id },
    update: {},
    create: { companyId: company.id, userId: customerUser.id, customerCode: "CUST-0001", displayName: "Northwind Retail" },
  });

  console.log("Seeding a sample order + pick task...");
  const order = await prisma.order.upsert({
    where: { companyId_orderNumber: { companyId: company.id, orderNumber: "ORD-10001" } },
    update: {},
    create: {
      companyId: company.id,
      warehouseId: warehouse.id,
      orderNumber: "ORD-10001",
      customerId: customer.id,
      status: "ALLOCATED",
      priority: 1,
      items: { create: [{ productId: product1.id, quantity: 5 }] },
    },
    include: { items: true },
  });
  const existingHistory = await prisma.orderStatusHistory.findFirst({ where: { orderId: order.id } });
  if (!existingHistory) {
    await prisma.orderStatusHistory.create({ data: { orderId: order.id, toStatus: "ALLOCATED" } });
  }

  const pickerEmployee = await prisma.employee.findFirst({ where: { employeeCode: "EMP-0005", companyId: company.id } });
  const existingTask = await prisma.task.findFirst({ where: { orderId: order.id, type: "PICKING" } });
  if (!existingTask) await prisma.task.create({
    data: {
      warehouseId: warehouse.id,
      orderId: order.id,
      type: "PICKING",
      status: "ASSIGNED",
      priority: 1,
      assigneeId: pickerEmployee?.id,
      assignedAt: new Date(),
      pickDetail: {
        create: {
          orderItemId: order.items[0].id,
          productId: product1.id,
          locationId: bin.id,
          quantityRequested: 5,
        },
      },
    },
  });

  console.log("Seed complete.");
  console.log(`Demo login password for all seeded users: ${DEMO_PASSWORD}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
