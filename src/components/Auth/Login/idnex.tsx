const loginKioskUser = async () => {
  const payload = {
    username: "desktop_client",
    password: "carwash_desktop_2024!",
    post_id: 6,
  };

  try {
    const response = await fetch(
      "https://qarshi-carwash.uz/api/v1/desktop/login-location/",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      }
    );

    const data = await response.json();

    // localStorage.setItem(
    //   "gw_services_cache_v1",
    //   JSON.stringify(data.available_services)
    // );
    if (response.ok && data.access_token) {
      console.log("✅ Login muvaffaqiyatli:", data);
      localStorage.setItem("access_token", data.access_token);
    } else {
      console.error("❌ Login xatolik:", response.status, data);
    }
  } catch (error) {
    console.error("🚨 Server bilan ulanishda xatolik:", error);
  }
};

export default loginKioskUser;
