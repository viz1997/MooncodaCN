"use client";

/**
 * 用户类型选择（商城 / 控制台）—— 2026-12-08
 *
 * 工作室要求「商城用户不能进控制台」。新注册用户默认是**商城用户**
 * （`storefront`，`/dashboard/**` 会被挡）；工作室在这里把用户改成
 * **控制台用户**（`console`）才能用控制台。
 */

import { App, Select } from "antd";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { updateUserAudienceAction } from "@/features/support/actions";

type Audience = "storefront" | "console";

const AUDIENCE_LABEL: Record<Audience, string> = {
  storefront: "商城用户",
  console: "控制台用户",
};

interface UserAudienceSelectProps {
  userId: string;
  currentAudience: Audience;
}

export function UserAudienceSelect({
  userId,
  currentAudience,
}: UserAudienceSelectProps) {
  const router = useRouter();
  const { message } = App.useApp();
  const [value, setValue] = useState<Audience>(currentAudience);
  const [isLoading, setIsLoading] = useState(false);

  const handleChange = async (next: string) => {
    if (next === value) return;
    setIsLoading(true);
    try {
      const res = await updateUserAudienceAction({
        userId,
        audience: next as Audience,
      });
      if (res?.data) {
        message.success(res.data.message);
        setValue(next as Audience);
        router.refresh();
      } else if (res?.serverError) {
        message.error(res.serverError);
      }
    } catch {
      message.error("操作失败");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Select
      value={value}
      onChange={handleChange}
      loading={isLoading}
      style={{ width: 120 }}
      options={(["storefront", "console"] as const).map((v) => ({
        value: v,
        label: AUDIENCE_LABEL[v],
      }))}
    />
  );
}
