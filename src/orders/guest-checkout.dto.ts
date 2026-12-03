import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class GuestCheckoutItemDto {
  @Type(() => Number) @IsInt() @Min(1) variantId: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(99) quantity: number;
}

export class GuestAddressDto {
  @IsString() @MinLength(3) @MaxLength(220) addressLine: string;
  @IsString() @MinLength(1) @MaxLength(100) area: string;
  @IsString() @MinLength(2) @MaxLength(100) city: string;
  @IsOptional() @IsString() @MaxLength(20) postalCode?: string;
  @IsOptional() @IsString() @MaxLength(240) notes?: string;
}

export class GuestCheckoutDto {
  @IsString() @MinLength(3) @MaxLength(120) customerName: string;
  @IsString() @Matches(/^01[3-9]\d{8}$/) phone: string;
  @ValidateNested() @Type(() => GuestAddressDto) address: GuestAddressDto;
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => GuestCheckoutItemDto)
  items: GuestCheckoutItemDto[];
  @IsOptional() @IsString() @MaxLength(40) couponCode?: string;
  @IsString() @Matches(/^(eps|cod)$/) paymentProvider: 'eps' | 'cod';
}
