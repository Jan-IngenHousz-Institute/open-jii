import { Module } from "@nestjs/common";

import { OrganizationModule } from "../organizations/organization.module";
import { UserTools } from "./presentation/user.tools";

@Module({ imports: [OrganizationModule], providers: [UserTools] })
export class UserToolsModule {}
